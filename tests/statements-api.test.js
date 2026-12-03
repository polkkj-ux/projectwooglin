// Statements API routes. LlamaCloud is mocked by intercepting fetch to api.cloud.llamaindex.ai; no live calls.
// Public-upload safeguards: page limit, random upload names, delete after reading, sealed review copies, sweep, cron.
import {test} from 'node:test';import assert from 'node:assert/strict';
import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import {createServer,CSP} from '../server.js';import {parseCSV} from '../lib/csv.js';import {evaluateRow} from '../lib/covenants.js';
import {CSV_COLUMNS,reviewItems,normalizeExtraction,sweepUploads,UPLOAD_PREFIX} from '../lib/statements.js';import {mockJob,fixtures} from './statement-mocks.js';
import {QUOTA_MSG} from '../lib/statements-routes.js';import {seal,unseal} from '../lib/extraction-token.js';import {STATEMENT_MAX_PAGES} from '../lib/limits.js';
import {deflateRawSync,inflateRawSync} from 'node:zlib';

const realFetch=globalThis.fetch;
// A stateful LlamaCloud double: files, extract jobs, deletes, cancels and listings, recorded call by call.
let llama=[];          // recorded LlamaCloud calls
let jobs=new Map();    // job id -> sequence of GET responses
let files=new Map();   // file id -> {id,name,created_at}
let fail={};           // e.g. {create:402} to make job creation answer 402
function mockLlama(){
 globalThis.fetch=async(url,init={})=>{const u=new URL(url),method=init.method||'GET';
  if(u.host!=='api.cloud.llamaindex.ai')return realFetch(url,init);
  const call={url:String(url),method,path:u.pathname,auth:init.headers?.Authorization};
  if(init.body instanceof FormData)call.uploadName=init.body.get('file')?.name;
  llama.push(call);
  const json=(b,status=200)=>({ok:status<400,status,json:async()=>b,text:async()=>JSON.stringify(b)});
  const err=(status,t)=>({ok:false,status,text:async()=>t});
  if(u.pathname==='/api/v1/beta/files'&&method==='POST'){const id='dfl-'+(files.size+1);files.set(id,{id,name:call.uploadName,created_at:new Date().toISOString()});return json({id});}
  if(u.pathname==='/api/v1/beta/files'&&method==='GET')return json([...files.values()]);
  if(u.pathname==='/api/v2/extract'&&method==='POST')return fail.create?err(fail.create,'{"detail":"Insufficient credits"}'):json({id:'ext-1',status:'PENDING'});
  if(u.pathname==='/api/v2/extract'&&method==='GET')return json({items:[...jobs.values()].map(q=>q[0])});
  let m=u.pathname.match(/^\/api\/v1\/beta\/files\/(.+)$/);
  if(m&&method==='DELETE'){if(!files.delete(m[1]))return err(404,'{}');return {ok:true,status:204,json:async()=>{throw Error('no body')},text:async()=>''};}
  m=u.pathname.match(/^\/api\/v2\/extract\/([^/]+)(\/cancel)?$/);
  if(m&&m[2]&&method==='POST'){const q=jobs.get(m[1]);if(q)q[0]={...q[0],status:'CANCELLED'};return json({});}
  if(m&&method==='DELETE'){if(fail.deleteJob)return err(fail.deleteJob,'{}');if(!jobs.delete(m[1]))return err(404,'{}');return json({});}
  if(m){const seq=jobs.get(m[1]);if(!seq)return err(404,'{"detail":"Job not found"}');return json(seq.length>1?seq.shift():seq[0]);}
  return err(500,'unexpected');};
}
const reset=()=>{llama=[];jobs=new Map();files=new Map();fail={};};
const start=async()=>{const s=createServer();await new Promise(r=>s.listen(0,'127.0.0.1',r));return {s,base:'http://127.0.0.1:'+s.address().port};};
const post=(base,p,b,h={})=>realFetch(base+p,{method:'POST',headers:{'content-type':'application/json',...h},body:JSON.stringify(b)});
async function withEnv(env,f){const old={};for(const k of Object.keys(env)){old[k]=process.env[k];if(env[k]===undefined)delete process.env[k];else process.env[k]=env[k];}
 try{return await f();}finally{for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}}
// A real three-page statements PDF (the synthetic BOR-09 fixture), so the page count is real.
const pdf=(await fs.readFile(new URL('../data/statements/BOR-09_2026-Q3.pdf',import.meta.url))).toString('base64');
const sevenPages=(await fs.readFile(new URL('fixtures/seven-pages.pdf',import.meta.url))).toString('base64');
const csvRows=parseCSV(await fs.readFile(new URL('../data/team/loan_covenants_extended.csv',import.meta.url),'utf8'));
const FIN_COLS=CSV_COLUMNS.filter(k=>!['record_id','source_document','synthetic'].includes(k));
const pick=(o,ks)=>Object.fromEntries(ks.map(k=>[k,o[k]??'']));
const allIds=items=>items.filter(i=>i.confirmable).map(i=>i.id);
const KEY={LLAMA_CLOUD_API_KEY:'test-key-not-real'};

test('POST /api/statements/extract: input checks and the page limit come before LlamaCloud; the upload goes under a random name',async()=>{
 mockLlama();reset();const {s,base}=await start();
 try{
  await withEnv({LLAMA_CLOUD_API_KEY:undefined},async()=>{
   const r=await post(base,'/api/statements/extract',{filename:'BOR-09_2026-Q3.pdf',base64:pdf});
   assert.equal(r.status,503);assert.match((await r.json()).error,/LLAMA_CLOUD_API_KEY is not set/);
   assert.equal((await post(base,'/api/statements/extract',{filename:'a.pdf',base64:'***'})).status,400);
   assert.equal((await post(base,'/api/statements/extract',{base64:pdf})).status,400);
   const txt=await post(base,'/api/statements/extract',{filename:'a.txt',base64:pdf});assert.equal(txt.status,415);assert.match((await txt.json()).error,/must be a PDF/);
  });
  await withEnv(KEY,async()=>{
   // Bad name: 400. Not a PDF by content: 415. Over the request limit: 413. A header but no readable PDF: 415.
   for(const [filename,base64,code] of [['../x.pdf',pdf,400],['BOR-09_2026-Q3.pdf',Buffer.from('not a pdf').toString('base64'),415],
    ['big.pdf',Buffer.concat([Buffer.from('%PDF-'),Buffer.alloc(5_300_000)]).toString('base64'),413],['broken.pdf',Buffer.from('%PDF-1.4 x').toString('base64'),415]]){
    const r=await post(base,'/api/statements/extract',{filename,base64});assert.equal(r.status,code,filename);}
   const seven=await post(base,'/api/statements/extract',{filename:'acme.pdf',base64:sevenPages});
   assert.equal(seven.status,422);assert.equal((await seven.json()).error,`Statement PDFs can have up to ${STATEMENT_MAX_PAGES} pages here; this one has 7. Upload only the pages with the quarterly statements.`);
   assert.equal(llama.length,0,'invalid or over-long files never reach LlamaCloud');
   const r=await post(base,'/api/statements/extract',{filename:'BOR-09_2026-Q3.pdf',base64:pdf});
   assert.equal(r.status,202);assert.deepEqual(await r.json(),{status:'pending',job_id:'ext-1',name:'BOR-09_2026-Q3.pdf',pages:3,borrower_id:'BOR-09',period:'2026-Q3'});
   // The sweep looks for abandoned uploads first (nothing to delete), then the upload and the job.
   assert.deepEqual(llama.map(c=>[c.method,c.path]),[['GET','/api/v1/beta/files'],['POST','/api/v1/beta/files'],['POST','/api/v2/extract']]);
   const up=llama.find(c=>c.uploadName);assert.match(up.uploadName,new RegExp(`^${UPLOAD_PREFIX}[0-9a-f-]{36}\\.pdf$`),'the visitor\'s filename never reaches LlamaCloud');
   assert.ok(llama.every(c=>c.auth==='Bearer test-key-not-real'));
  });
  const x=await post(base,'/api/statements/extract',{filename:'a.pdf',base64:pdf},{Origin:'https://evil.example'});assert.equal(x.status,403);
 }finally{globalThis.fetch=realFetch;s.close();}
});

test('credits used up (LlamaCloud 402): a plain message, and the uploaded file is deleted again',async()=>{
 mockLlama();reset();fail.create=402;const {s,base}=await start();
 try{await withEnv(KEY,async()=>{
  const r=await post(base,'/api/statements/extract',{filename:'BOR-09_2026-Q3.pdf',base64:pdf});
  assert.equal(r.status,503);assert.equal((await r.json()).error,QUOTA_MSG);
  assert.equal(files.size,0,'the file uploaded before the 402 is deleted');
  assert.ok(llama.some(c=>c.method==='DELETE'&&c.path.startsWith('/api/v1/beta/files/')));
 });}finally{globalThis.fetch=realFetch;s.close();}
});

test('GET /api/statements/job: pending, then on completion the review, a sealed copy, and the job and file deleted from LlamaCloud',async()=>{
 mockLlama();reset();const {s,base}=await start();
 const done=mockJob('BOR-09');done.file_input='dfl-9';files.set('dfl-9',{id:'dfl-9',name:UPLOAD_PREFIX+'x.pdf',created_at:new Date().toISOString()});
 jobs=new Map([['ext-p',[{id:'ext-p',status:'RUNNING'}]],['ext-f',[{id:'ext-f',status:'FAILED',error_message:'bad pdf',file_input:'dfl-f'}]],['ext-c',[done]]]);
 files.set('dfl-f',{id:'dfl-f',name:UPLOAD_PREFIX+'f.pdf'});
 try{await withEnv(KEY,async()=>{
  assert.deepEqual(await (await realFetch(base+'/api/statements/job?id=ext-p')).json(),{status:'pending',job_id:'ext-p'});
  assert.ok(jobs.has('ext-p'),'a running job is left alone');
  const f=await (await realFetch(base+'/api/statements/job?id=ext-f')).json();
  assert.deepEqual(f,{status:'failed',job_id:'ext-f',error:'bad pdf',deleted_from_llamacloud:true});assert.ok(!jobs.has('ext-f')&&!files.has('dfl-f'));
  const j=await (await realFetch(base+'/api/statements/job?id=ext-c&name=BOR-09_2026-Q3.pdf')).json();
  assert.equal(j.status,'completed');assert.equal(j.borrower_id,'BOR-09');assert.equal(j.blocked,true);assert.equal(j.row,null);
  assert.equal(j.items.length,reviewItems(normalizeExtraction(mockJob('BOR-09'))).length);assert.equal(j.items.length,96);
  assert.equal(j.inputs.ttm_ebitda_usd.value,'325000.00');assert.ok(j.tieouts.length>0);assert.ok(j.blockers.some(b=>/not confirmed/.test(b)));
  assert.equal(j.deleted_from_llamacloud,true);assert.ok(!jobs.has('ext-c'),'job (with its values) deleted');assert.ok(!files.has('dfl-9'),'file deleted');
  const order=llama.filter(c=>c.method==='DELETE').map(c=>c.path);assert.deepEqual(order.slice(-2),['/api/v2/extract/ext-c','/api/v1/beta/files/dfl-9'],'job first, then file');
  assert.match(j.extraction,/^v1\./);assert.deepEqual(unseal(j.extraction,{key:KEY.LLAMA_CLOUD_API_KEY}).extract_result,done.extract_result);
  // Polling again after deletion: a clear 410, not a LlamaCloud error.
  const again=await realFetch(base+'/api/statements/job?id=ext-c');assert.equal(again.status,410);assert.match((await again.json()).error,/already been read and deleted/);
  assert.equal((await realFetch(base+'/api/statements/job?id=../x')).status,400);
 });
 await withEnv({LLAMA_CLOUD_API_KEY:undefined},async()=>{assert.equal((await realFetch(base+'/api/statements/job?id=ext-c')).status,503);});
 }finally{globalThis.fetch=realFetch;s.close();}
});

test('POST /api/statements/confirm with the sealed copy: covenant row and engine result; an edited or foreign copy is refused',async()=>{
 mockLlama();reset();const {s,base}=await start();const job=mockJob('BOR-01');jobs=new Map([['ext-c',[job]]]);
 try{await withEnv(KEY,async()=>{
  const prev=await (await realFetch(base+'/api/statements/job?id=ext-c&name=BOR-01_2026-Q3.pdf')).json();
  const copy=prev.extraction;assert.ok(copy.length<100_000,'fits the plain JSON request limit');
  const r=await post(base,'/api/statements/confirm',{extraction:copy,name:'BOR-01_2026-Q3.pdf',confirmed:allIds(prev.items)});
  assert.equal(r.status,200);const j=await r.json();
  assert.equal(j.blocked,false,j.blockers.join(' | '));
  const csvRow=csvRows.find(x=>x.borrower_id==='BOR-01'&&x.period==='2026-Q3');
  assert.deepEqual(pick(j.row,FIN_COLS),pick(csvRow,FIN_COLS));assert.equal(j.row.source_document,'BOR-01_2026-Q3.pdf');
  assert.equal(j.engine.status,evaluateRow(pick(csvRow,CSV_COLUMNS)).status);assert.equal(j.engine.dscr.value,evaluateRow(pick(csvRow,CSV_COLUMNS)).dscr.value);
  assert.match(j.statements_csv,/^line_item,amount_usd\n/);
  assert.equal((await (await post(base,'/api/statements/confirm',{extraction:copy,name:'BOR-01_2026-Q3.pdf',confirmed:[]})).json()).blocked,true);
  assert.equal((await post(base,'/api/statements/confirm',{extraction:copy,name:'BOR-01_2026-Q3.pdf',confirmed:['DROP TABLE']})).status,400);
  // Edited values: the seal no longer matches. A copy sealed with another server's key: refused too.
  const [v,body,sig]=copy.split('.');const o=JSON.parse(inflateRawSync(Buffer.from(body,'base64url')));o.job.extract_result.quarters[3].capex='(1.00)';
  const forged=`${v}.${deflateRawSync(Buffer.from(JSON.stringify(o))).toString('base64url')}.${sig}`;
  for(const bad of [forged,seal(job,{key:'another-key'}),'v1.x.y','nonsense']){const b=await post(base,'/api/statements/confirm',{extraction:bad,confirmed:[]});assert.equal(b.status,400);assert.match((await b.json()).error,/not valid/);}
  const old=seal(job,{now:Date.now()-25*3600_000});const e=await post(base,'/api/statements/confirm',{extraction:old,confirmed:[]});assert.equal(e.status,410);
  // The old job_id path is gone: the job no longer exists at LlamaCloud.
  const gone=await post(base,'/api/statements/confirm',{job_id:'ext-c',confirmed:[]});assert.equal(gone.status,410);
  assert.equal((await post(base,'/api/statements/confirm',{confirmed:[]})).status,400);
  // A visitor's own statements (any filename): labelled UPLOAD and reviewed for the latest quarter found.
  const own=await (await post(base,'/api/statements/confirm',{extraction:copy,name:'acme-q3.pdf',confirmed:[]})).json();
  assert.equal(own.borrower_id,'UPLOAD');assert.equal(own.period,'2026-Q3');assert.equal(own.blocked,true);
 });}finally{globalThis.fetch=realFetch;s.close();}
});

test('sweep: deletes only abandoned uploads (our prefix, older than 30 min) and the jobs that read them; a job that cannot be deleted keeps its file',async()=>{
 mockLlama();reset();const now=Date.now(),ago=m=>new Date(now-m*60_000).toISOString();
 files=new Map([['dfl-old',{id:'dfl-old',name:UPLOAD_PREFIX+'a.pdf',created_at:ago(90)}],['dfl-new',{id:'dfl-new',name:UPLOAD_PREFIX+'b.pdf',created_at:ago(5)}],
  ['dfl-team',{id:'dfl-team',name:'BOR-09_2026-Q3.pdf',created_at:ago(9999)}],['dfl-stuck',{id:'dfl-stuck',name:UPLOAD_PREFIX+'c.pdf',created_at:ago(90)}]]);
 jobs=new Map([['ext-old',[{id:'ext-old',status:'RUNNING',file_input:'dfl-old',created_at:ago(90)}]],['ext-new',[{id:'ext-new',status:'RUNNING',file_input:'dfl-new'}]],
  ['ext-team',[{id:'ext-team',status:'COMPLETED',file_input:'dfl-team'}]],['ext-stuck',[{id:'ext-stuck',status:'COMPLETED',file_input:'dfl-stuck'}]]]);
 try{
  const realDelete=fail;fail={};
  // ext-stuck's delete fails: answer 500 for that one job only.
  const inner=globalThis.fetch;globalThis.fetch=async(url,init={})=>String(url).includes('/api/v2/extract/ext-stuck')&&init.method==='DELETE'?{ok:false,status:500,text:async()=>''}:inner(url,init);
  const r=await sweepUploads({key:'k',now});
  assert.deepEqual(r,{files:1,jobs:1,failed:1});
  assert.deepEqual([...files.keys()].sort(),['dfl-new','dfl-stuck','dfl-team']);assert.deepEqual([...jobs.keys()].sort(),['ext-new','ext-stuck','ext-team']);
  assert.ok(llama.some(c=>c.path==='/api/v2/extract/ext-old/cancel'),'a still-running abandoned job is cancelled before it is deleted');
  void realDelete;
 }finally{globalThis.fetch=realFetch;}
});

test('GET /api/statements/cleanup (Vercel cron): only with the CRON_SECRET bearer; otherwise it does not exist',async()=>{
 mockLlama();reset();const {s,base}=await start();const get=h=>realFetch(base+'/api/statements/cleanup',{headers:h});
 try{
  await withEnv({CRON_SECRET:undefined,...KEY},async()=>{assert.equal((await get({authorization:'Bearer x'})).status,404);});
  await withEnv({CRON_SECRET:'s3cret-value',...KEY},async()=>{
   assert.equal((await get({})).status,404);assert.equal((await get({authorization:'Bearer wrong'})).status,404);
   const ok=await get({authorization:'Bearer s3cret-value'});assert.equal(ok.status,200);assert.deepEqual(await ok.json(),{ok:true,files:0,jobs:0,failed:0});
  });
  const v=JSON.parse(await fs.readFile(new URL('../vercel.json',import.meta.url),'utf8'));
  assert.deepEqual(v.crons,[{path:'/api/statements/cleanup',schedule:'0 6 * * *'}]);
 }finally{globalThis.fetch=realFetch;s.close();}
});

test('GET /api/statements/saved and confirm from a saved extraction work with no key configured',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'stmt-saved-'));
 const job=mockJob('BOR-09');
 await fs.writeFile(path.join(dir,'BOR-09_2026-Q3.extracted.json'),JSON.stringify({pdf:'BOR-09_2026-Q3.pdf',pdf_sha256:'ab'.repeat(32),configuration:{tier:'agentic',version:'2.5',cite_sources:true,confidence_scores:true},extracted_at:'2026-11-08T12:00:00Z',synthetic:true,job_id:job.id,status:job.status,extract_result:job.extract_result,extract_metadata:job.extract_metadata}));
 await fs.writeFile(path.join(dir,'notes.txt'),'ignored');
 const {s,base}=await start();
 try{await withEnv({LLAMA_CLOUD_API_KEY:undefined,STATEMENTS_SAVED_DIR:dir},async()=>{
  const list=await (await realFetch(base+'/api/statements/saved')).json();
  assert.equal(list.llama_configured,false);assert.equal(list.saved.length,1);
  assert.deepEqual(list.saved[0],{name:'BOR-09_2026-Q3',pdf:'BOR-09_2026-Q3.pdf',pdf_sha256:'ab'.repeat(32),extracted_at:'2026-11-08T12:00:00Z',configuration:{tier:'agentic',version:'2.5',cite_sources:true,confidence_scores:true},synthetic:true,citation_summary:null,borrower_id:'BOR-09',period:'2026-Q3'});
  const one=await (await realFetch(base+'/api/statements/saved?name=BOR-09_2026-Q3')).json();
  assert.equal(one.saved.name,'BOR-09_2026-Q3');assert.equal(one.blocked,true);
  const c=await (await post(base,'/api/statements/confirm',{saved:'BOR-09_2026-Q3',confirmed:allIds(one.items)})).json();
  assert.equal(c.blocked,false,c.blockers.join(' | '));assert.equal(c.row.synthetic,'true');assert.equal(c.row.debt_usd,'1270000.00');
  assert.equal(c.engine.record_id,'COV-09-3');
  assert.equal((await realFetch(base+'/api/statements/saved?name=nope')).status,404);
  assert.equal((await realFetch(base+'/api/statements/saved?name=..%2F..%2Fpackage')).status,400);
  assert.equal((await post(base,'/api/statements/confirm',{saved:'../x',confirmed:[]})).status,400);
 });
 // The default saved directory is data/statements (empty of extractions until the live run).
 await withEnv({STATEMENTS_SAVED_DIR:undefined},async()=>{const r=await realFetch(base+'/api/statements/saved');assert.equal(r.status,200);assert.ok(Array.isArray((await r.json()).saved));});
 }finally{s.close();await fs.rm(dir,{recursive:true,force:true});}
});

test('the statements page is served with the same headers and CSP as /app; unknown statements routes 404; existing routes unchanged',async()=>{
 const {s,base}=await start();try{
  const app=await realFetch(base+'/app');
  for(const p of ['/statements','/statements/','/statements.html']){const r=await realFetch(base+p);assert.equal(r.status,200,p);
   for(const h of ['content-type','cache-control','x-content-type-options','content-security-policy'])assert.equal(r.headers.get(h),app.headers.get(h),`${p} ${h}`);
   assert.equal(r.headers.get('content-security-policy'),CSP);}
  assert.equal((await realFetch(base+'/api/statements/nope')).status,404);
  assert.equal((await realFetch(base+'/api/health')).status,200);
  assert.equal((await (await realFetch(base+'/api/covenants')).json()).summary.rows,36);
 }finally{s.close();}
});

test('vercel.json serves /statements like /app and bundles the page',async()=>{
 const v=JSON.parse(await fs.readFile(new URL('../vercel.json',import.meta.url),'utf8'));
 assert.ok(v.rewrites.some(r=>r.source==='/statements'&&r.destination==='/statements.html'));
 assert.ok(v.rewrites.some(r=>r.source==='/app'&&r.destination==='/app.html'));
 assert.match(v.functions['api/index.js'].includeFiles,/public\/statements\.html/);
 assert.equal(v.headers[0].source,'/(.*)');
 assert.ok(fixtures.borrowers['BOR-09']);
});

test('your own statements: values checked by eye on their page let the covenant tests run, and the result says so and names its limits',async()=>{
 const {s,base}=await start();
 try{await withEnv({LLAMA_CLOUD_API_KEY:undefined},async()=>{
  // The saved BOR-09 extraction reviewed as a borrower that is not in the sample data.
  const as={saved:'BOR-09_2026-Q3',borrower_id:'UPLOAD',period:'2026-Q3'};
  const first=await (await post(base,'/api/statements/confirm',as)).json();
  const conf=allIds(first.items),eye=first.items.filter(i=>i.eye_checkable).map(i=>i.id);
  assert.ok(eye.length>0&&eye.every(id=>!conf.includes(id)),'eye checks are offered only where a normal confirmation is not');
  const without=await (await post(base,'/api/statements/confirm',{...as,confirmed:conf})).json();
  assert.equal(without.blocked,true);assert.ok(without.blockers.some(b=>/mark it "Checked on page \d"/.test(b)));
  const r=await (await post(base,'/api/statements/confirm',{...as,confirmed:conf,checked_on_page:eye})).json();
  assert.equal(r.blocked,false,r.blockers.join(' | '));assert.ok(r.checked_on_page.length>0&&r.checked_on_page.every(id=>eye.includes(id)));
  assert.deepEqual(r.limits_from,{source:'policy',limits:{max_leverage:'3.00',min_dscr:'1.20',min_fccr:'1.10',min_current_ratio:'1.25'}});
  assert.equal(r.row.max_leverage,'3.00');assert.ok(r.engine&&r.statements_csv);
  // Eye checks cannot stand in for anything else: a value with a confirmable citation still needs "Confirm".
  const swapped=await (await post(base,'/api/statements/confirm',{...as,confirmed:[],checked_on_page:[...conf,...eye]})).json();
  assert.equal(swapped.blocked,true);assert.ok(swapped.blockers.some(b=>/is not confirmed yet/.test(b)));
  assert.equal((await post(base,'/api/statements/confirm',{...as,checked_on_page:['DROP TABLE']})).status,400);
  // A borrower in the data keeps its own limits.
  assert.deepEqual((await (await post(base,'/api/statements/confirm',{saved:'BOR-09_2026-Q3'})).json()).limits_from,{source:'csv',record_id:'COV-09-3'});
 });}finally{s.close();}
});
