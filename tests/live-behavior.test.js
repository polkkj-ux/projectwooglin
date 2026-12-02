// What the public demo actually does without OPT_URL, LLAMA_CLOUD_API_KEY or Supabase (post1 Task 5),
// pinned so the on-screen explanations in public/app.html and public/statements.html stay true.
import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';
import {createServer} from '../server.js';

const listen=async s=>{await new Promise(r=>s.listen(0,'127.0.0.1',r));return `http://127.0.0.1:${s.address().port}`;};
const post=(base,path,body)=>fetch(base+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
async function demoEnv(f){const keep={};for(const k of ['OPT_URL','LLAMA_CLOUD_API_KEY']){keep[k]=process.env[k];delete process.env[k];}
 try{return await f();}finally{for(const [k,v] of Object.entries(keep))if(v!==undefined)process.env[k]=v;}}
const page=n=>fs.readFile(new URL('../public/'+n,import.meta.url),'utf8');

test('cure plans on the demo: served from the Gurobi snapshot, re-checked (not re-solved) under changed terms; cure-term what-ifs need the solver',async()=>{
 const s=createServer(),base=await listen(s);
 try{await demoEnv(async()=>{
  const get=await (await fetch(base+'/api/cure?borrower=BOR-01&period=2026-Q3')).json();
  assert.equal(get.source,'snapshot');assert.equal(get.live_solver,false);assert.ok(get.solved_at);
  const terms={modes:{leverage:'maintenance',dscr:'maintenance',fccr:'off',current_ratio:'off'}};
  const changed=await (await post(base,'/api/cure',{borrower:'BOR-01',period:'2026-Q3',settings:terms})).json();
  assert.equal(changed.source,'snapshot','changed covenant terms reuse the stored plans');assert.equal(changed.solved_at,get.solved_at);
  assert.deepEqual(changed.settings.modes,terms.modes,'and re-check them under the new terms');
  const whatIf=await post(base,'/api/cure',{borrower:'BOR-01',period:'2026-Q3',overrides:{cures_remaining_4q:0}});
  assert.equal(whatIf.status,503);assert.match((await whatIf.json()).reason,/needs the live solver/);
 });}finally{s.close();}
 const app=await page('app.html');
 assert.match(app,/if\(j\.live_solver\)out\.push\(cureForm\(j,b,body\)\);\r?\n else out\.push\(h\('p',\{class:'muted cx-note'\},'Served from a saved snapshot; this site does not re-solve\./,'the snapshot note shows whenever the what-if form does not');
 assert.match(app,/Solved offline with Gurobi \$\{j\.gurobi_version/,'the line above it names the solver and version');
 assert.match(app,/so it is not available while an uploaded CSV or policy is in use/);assert.match(app,/if\(lastCsv\|\|lastPolicy\)return Promise\.resolve\(null\);/);
});

test('policy upload on the demo: TXT and PDF (text or scanned) work without any key; the policy is cited and checked, but limits come from the CSV; nothing is stored',async()=>{
 const s=createServer(),base=await listen(s);
 try{await demoEnv(async()=>{
  const policy=(await fs.readFile(new URL('../data/documents/loan-policy.txt',import.meta.url),'utf8')).replace('maximum 3.00','maximum 2.00');
  const parsed=await (await post(base,'/api/policy/parse',{filename:'my-policy.txt',base64:Buffer.from(policy).toString('base64')})).json();
  assert.equal(parsed.status,'completed');
  const scan=await fs.readFile(new URL('fixtures/policy-scanned.pdf',import.meta.url));
  const pdf=await (await post(base,'/api/policy/parse',{filename:'my-policy.pdf',base64:scan.toString('base64')})).json();
  assert.equal(pdf.status,'completed');assert.deepEqual(pdf.ocr_pages,[1,2],'a scanned policy is read by OCR with no LlamaCloud key');
  const before=await (await fetch(base+'/api/covenants')).json();
  const after=await (await post(base,'/api/covenants',{policy:parsed.text,policy_name:'my-policy.txt'})).json();
  assert.equal(after.policy.definitions.leverage.source_document,'my-policy.txt');assert.match(after.policy.definitions.leverage.quote,/maximum 2\.00/);
  assert.ok(after.policy.warnings.some(w=>/Row threshold 3\.00 for leverage does not appear/.test(w)),'a differing policy figure is flagged');
  const lev=d=>d.results.find(r=>r.record_id==='COV-01-3').leverage;
  assert.equal(lev(after).limit,'3.00');assert.equal(lev(after).status,lev(before).status,'the limit still comes from the CSV');
 });}finally{s.close();}
 const app=await page('app.html');
 assert.match(app,/each test’s limit still comes from the CSV, and a policy figure that differs is flagged for review/);
 assert.match(app,/Nothing is saved on the server\./);
 assert.match(app,/A PDF is read on this server: its text directly, and scanned pages with OCR/);
 assert.doesNotMatch(app,/store\.set\('cm\.(csv|policy|terms)/,'uploads and terms are never written to storage');
});

test('statement reading on the demo: upload is off without a key and says why; saved synthetic extractions are served',async()=>{
 const s=createServer(),base=await listen(s);
 try{await demoEnv(async()=>{
  const saved=await (await fetch(base+'/api/statements/saved')).json();
  assert.equal(saved.llama_configured,false);assert.ok(saved.saved.length>=2);assert.ok(saved.saved.every(x=>x.synthetic===true));
  const up=await post(base,'/api/statements/extract',{filename:'BOR-01_2026-Q3.pdf',base64:Buffer.from('%PDF-1.4 x').toString('base64')});
  assert.equal(up.status,503);assert.match((await up.json()).error,/not enabled on this server/);
 });}finally{s.close();}
 const st=await page('statements.html');
 assert.match(st,/\$\('pick'\)\.disabled=!\(S\.key&&\$\('okShare'\)\.checked\);/);
 assert.match(st,/The live site has no extraction key, so upload is switched off and saved extractions are shown\./,'same words as the landing page');
});
