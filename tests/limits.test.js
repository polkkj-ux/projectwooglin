// Upload limits and errors (post1 Task 4): lib/limits.js is the single source; the local server and the
// Vercel entry must enforce it identically; the pages' copies must not drift.
import {test} from 'node:test';import assert from 'node:assert/strict';import http from 'node:http';import fs from 'node:fs/promises';
import {createServer} from '../server.js';import vercelHandler from '../api/index.js';
import {LIMITS,BODY,VERCEL_BODY_LIMIT,fmtSize,readBody} from '../lib/limits.js';import {PassThrough} from 'node:stream';

const listen=async srv=>{await new Promise(r=>srv.listen(0,'127.0.0.1',r));return `http://127.0.0.1:${srv.address().port}`;};
// The Vercel function behind the vercel.json rewrite: /api/<path> arrives as /api/index?__p=<path>.
const vercelServer=()=>http.createServer((req,res)=>{const u=new URL(req.url,'http://x');req.url=`/api/index?__p=${u.pathname.replace(/^\/api\//,'')}${u.search.replace(/^\?/,'&')}`;return vercelHandler(req,res);});
const post=(base,path,body)=>fetch(base+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
const file=(name,bytes)=>({filename:name,base64:Buffer.from(bytes).toString('base64')});
const pdfOf=n=>Buffer.concat([Buffer.from('%PDF-1.4\n'),Buffer.alloc(n-9,0x20)]);
async function noKey(f){const k=process.env.LLAMA_CLOUD_API_KEY;delete process.env.LLAMA_CLOUD_API_KEY;try{return await f();}finally{if(k!==undefined)process.env.LLAMA_CLOUD_API_KEY=k;}}
async function expectErr(res,status,re){assert.equal(res.status,status);const j=await res.json();assert.deepEqual(Object.keys(j),['error']);if(re)assert.match(j.error,re);return j.error;}
// A raw request, so a test can declare a Content-Length or stream a body with no length at all.
// Its own connection (agent:false), closed once the answer is read: a refused upload leaves the server waiting for
// the rest of that body, so the connection must never be reused for another request.
function raw(base,path,{headers={},chunks=[]}){
 return new Promise((ok,no)=>{const u=new URL(base+path);
  let answered=false;const timer=setTimeout(()=>{req.destroy();no(Error('No answer within 5 s: the server is waiting for a body it should have refused'));},5000);
  const req=http.request({host:u.hostname,port:u.port,path:u.pathname,method:'POST',agent:false,headers:{'content-type':'application/json',...headers}},res=>{answered=true;let t='';res.on('data',c=>t+=c);res.on('end',()=>{clearTimeout(timer);req.destroy();ok({status:res.statusCode,body:JSON.parse(t)});});});
  // The server may close once it has answered. A reset before any answer is a failure, never a silent wait
  // (on Windows a reset can arrive before the response is read; that is what this guards against).
  req.on('error',e=>{if(answered&&['EPIPE','ECONNRESET'].includes(e.code))return;clearTimeout(timer);no(Error(`Connection ${e.code||e.message} before the server's answer was read`));});
  (async()=>{for(const c of chunks){if(req.destroyed)break;req.write(c);await new Promise(r=>setImmediate(r));}req.end();})();
 });
}

test('limits sit under Vercel\'s 4.5 MB body limit and well above every sample file',async()=>{
 assert.ok(BODY.pdf<VERCEL_BODY_LIMIT&&BODY.data<VERCEL_BODY_LIMIT&&BODY.json<VERCEL_BODY_LIMIT);
 assert.ok(Math.ceil(LIMITS.pdf/3)*4+200<=BODY.pdf,'a full-size PDF plus its JSON wrapper fits the PDF body limit');
 for(const [f,max] of [['data/statements/BOR-01_2026-Q3.pdf',LIMITS.pdf],['data/statements/BOR-09_2026-Q3.pdf',LIMITS.pdf],['data/team/loan_covenants_extended.csv',LIMITS.text],['data/team/sample-statements.csv',LIMITS.text],['data/documents/loan-policy.txt',LIMITS.text],['data/team/covenant-policy-addendum.txt',LIMITS.text]])
  assert.ok((await fs.stat(new URL('../'+f,import.meta.url))).size*10<max,f+' is under a tenth of its limit');
 assert.equal(fmtSize(1_000_000),'1 MB');assert.equal(fmtSize(1_000_001),'1.01 MB');assert.equal(fmtSize(3_000_000),'3 MB');assert.equal(fmtSize(100_000),'100 KB');
});

test('statement PDFs: just under passes the checks, just over is 413, wrong type 415, empty 400',async()=>{
 const s=createServer(),base=await listen(s);
 try{await noKey(async()=>{
  await expectErr(await post(base,'/api/statements/extract',file('BOR-01_2026-Q3.pdf',pdfOf(LIMITS.pdf))),503,/LLAMA_CLOUD_API_KEY/); // passed size and type; stops only for the missing key
  const e=await expectErr(await post(base,'/api/statements/extract',file('BOR-01_2026-Q3.pdf',pdfOf(LIMITS.pdf+1))),413);
  assert.equal(e,'Statements up to 3 MB. This file is 3.01 MB.');
  await expectErr(await post(base,'/api/statements/extract',file('BOR-01_2026-Q3.pdf','PK\x03\x04 a zip renamed to pdf')),415,/not a PDF/);
  await expectErr(await post(base,'/api/statements/extract',file('BOR-01_2026-Q3.docx',pdfOf(1000))),415,/must be a PDF/);
  await expectErr(await post(base,'/api/statements/extract',file('BOR-01_2026-Q3.pdf','')),400,/empty/);
 });}finally{s.close();}
});

test('policy uploads: TXT up to 1 MB and valid UTF-8, PDF up to 3 MB with a PDF header, empty refused',async()=>{
 const s=createServer(),base=await listen(s);
 try{await noKey(async()=>{
  const under=await post(base,'/api/policy/parse',file('policy.txt','a'.repeat(LIMITS.text)));assert.equal(under.status,200);assert.equal((await under.json()).text.length,LIMITS.text);
  assert.equal(await expectErr(await post(base,'/api/policy/parse',file('policy.txt','a'.repeat(LIMITS.text+1))),413),'Policy text files up to 1 MB. This file is 1.01 MB.');
  await expectErr(await post(base,'/api/policy/parse',file('policy.pdf',pdfOf(LIMITS.pdf))),415,/could not be read as a PDF/); // passed size and type checks; a header alone is not a readable PDF
  assert.equal(await expectErr(await post(base,'/api/policy/parse',file('policy.pdf',pdfOf(LIMITS.pdf+1))),413),'Policy PDFs up to 3 MB. This file is 3.01 MB.');
  await expectErr(await post(base,'/api/policy/parse',file('policy.txt',Buffer.from([0xff,0xfe,0x41,0x00]))),415,/not a plain-text file/);
  await expectErr(await post(base,'/api/policy/parse',file('policy.pdf','plain text, not a PDF')),415,/not a PDF/);
  await expectErr(await post(base,'/api/policy/parse',file('policy.docx','x')),415,/PDF or TXT/);
  await expectErr(await post(base,'/api/policy/parse',file('policy.txt','')),400,/empty/);
 });}finally{s.close();}
});

test('CSV and policy text sent as JSON: up to 1 MB each, plain text only, empty refused',async()=>{
 const s=createServer(),base=await listen(s);
 try{
  // Just under: the team CSV with an extra column padded so the whole file is exactly 1 MB. It still runs.
  const lines=(await fs.readFile(new URL('../data/team/loan_covenants_extended.csv',import.meta.url),'utf8')).split(/\r?\n/).filter(Boolean);
  const base1=[lines[0]+',note',...lines.slice(1).map(l=>l+',')].join('\n');const csv=base1.replace(/,\n/,','+'x'.repeat(LIMITS.text-Buffer.byteLength(base1))+'\n');
  assert.equal(Buffer.byteLength(csv),LIMITS.text);
  const ok=await post(base,'/api/covenants',{csv});assert.equal(ok.status,200);assert.ok((await ok.json()).results.length>0);
  assert.equal(await expectErr(await post(base,'/api/covenants',{csv:csv+'x'}),413),'CSV files up to 1 MB. This file is 1.01 MB.');
  await expectErr(await post(base,'/api/covenants',{policy:'p'.repeat(LIMITS.text+1)}),413,/^Policy text up to 1 MB/);
  await expectErr(await post(base,'/api/covenants',{csv:'record_id,borrower_id\u0000\u0001\n'}),415,/not a plain-text CSV/);
  await expectErr(await post(base,'/api/covenants',{csv:''}),400,/empty/i);
  for(const path of ['/api/recommend','/api/reporting','/api/callprep']){
   await expectErr(await post(base,path,{csv:'x'.repeat(LIMITS.text+1),borrower:'BOR-01',period:'2026-Q3'}),413,/^CSV files up to 1 MB/);
   await expectErr(await post(base,path,{csv:'a,b\u0000\n',borrower:'BOR-01',period:'2026-Q3'}),415,/not a plain-text CSV/);
  }
 }finally{s.close();}
});

test('request bodies: an over-limit Content-Length is refused before the body is read; a streamed body stops at the limit',async()=>{
 const s=createServer(),base=await listen(s);
 try{
  // Declares 5 MB but sends almost nothing: the 413 arrives anyway, so the server never waited for the body.
  const declared=await raw(base,'/api/statements/extract',{headers:{'content-length':'5000000'},chunks:['{"filename":"a.pdf"']});
  assert.equal(declared.status,413);assert.equal(declared.body.error,'Statements up to 3 MB. This file is about 3.75 MB.');
  // No Content-Length: a streamed body stops being stored once it passes the limit. Checked on the body reader
  // itself, because how a socket behaves when the server answers mid-upload differs between Linux and Windows.
  // 10 KB at a time with a pause between, as a network delivers it; record how much had arrived when it refused.
  const stream=new PassThrough();stream.headers={'transfer-encoding':'chunked'};let sent=0,at=null;
  const read=readBody(stream,BODY.json).then(()=>null,err=>{at=sent;return err;});
  for(let n=0;n<30&&at===null;n++){stream.write(Buffer.alloc(10_000,0x78));sent+=10_000;await new Promise(r=>setImmediate(r));}stream.end();
  const err=await read;assert.equal(err?.status,413);assert.equal(err.message,'Requests up to 100 KB. This file is larger than that.');
  assert.ok(at!==null&&at<=BODY.json+10_000,`refused after ${at} bytes, within one chunk of the 100 KB limit`);
  await expectErr(await post(base,'/api/cure',{borrower:'BOR-01',period:'2026-Q3',pad:'x'.repeat(LIMITS.json)}),413,/^Requests up to 100 KB/);
  await expectErr(await fetch(base+'/api/cure',{method:'POST',body:'{not json'}),400,/not valid JSON/);
 }finally{s.close();}
});

test('the Vercel entry (api/index.js) and the local server give identical answers at every limit',async()=>{
 const a=createServer(),b=vercelServer(),A=await listen(a),B=await listen(b);
 const cases=[
  ['/api/statements/extract',file('BOR-01_2026-Q3.pdf',pdfOf(LIMITS.pdf))],['/api/statements/extract',file('BOR-01_2026-Q3.pdf',pdfOf(LIMITS.pdf+1))],
  ['/api/statements/extract',file('BOR-01_2026-Q3.pdf','not a pdf')],['/api/statements/extract',file('BOR-01_2026-Q3.pdf','')],
  ['/api/policy/parse',file('p.txt','a'.repeat(LIMITS.text))],['/api/policy/parse',file('p.txt','a'.repeat(LIMITS.text+1))],
  ['/api/policy/parse',file('p.txt',Buffer.from([0xff]))],['/api/policy/parse',file('p.pdf',pdfOf(LIMITS.pdf+1))],
  ['/api/covenants',{csv:'x'.repeat(LIMITS.text+1)}],['/api/covenants',{csv:'a\u0000'}],['/api/recommend',{csv:''}],
  ['/api/cure',{pad:'x'.repeat(LIMITS.json)}],['/api/no-such-route',{}],
 ];
 try{await noKey(async()=>{for(const [path,body] of cases){
  const [x,y]=await Promise.all([post(A,path,body),post(B,path,body)]);
  assert.equal(y.status,x.status,path);assert.deepEqual(await y.json(),await x.json(),path);
 }});
  const declared=await Promise.all([A,B].map(base=>raw(base,'/api/policy/parse',{headers:{'content-length':'6000000'},chunks:['{']})));
  assert.deepEqual(declared[1],declared[0]);assert.equal(declared[0].status,413);
 }finally{a.close();b.close();}
});

test('the pages show and pre-check the same limits as lib/limits.js',async()=>{
 for(const page of ['app.html','statements.html']){
  const html=await fs.readFile(new URL('../public/'+page,import.meta.url),'utf8');
  const m=html.match(/const UPLOAD_LIMITS=\{text:([\d_]+),pdf:([\d_]+)\};/);assert.ok(m,page+' defines UPLOAD_LIMITS');
  assert.deepEqual({text:Number(m[1].replaceAll('_','')),pdf:Number(m[2].replaceAll('_',''))},{text:LIMITS.text,pdf:LIMITS.pdf},page);
  const spans=[...html.matchAll(/data-limit="(text|pdf)">([^<]*)</g)];assert.ok(spans.length,page+' shows a limit before a file is picked');
  for(const [,k,t] of spans)assert.equal(t,fmtSize(LIMITS[k]),page+' '+k);
  assert.doesNotMatch(html,/5\*1024\*1024|4_000_000|3_000_000\)return|up to 5 MB|Maximum [34] MB/,page+' has no old hard-coded limit');
 }
});
