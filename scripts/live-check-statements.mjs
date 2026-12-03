// One live check of the public statement-upload path against real LlamaCloud, run by a team member locally:
//   node --env-file=.env scripts/live-check-statements.mjs            full check (one 3-page extraction, about 75 credits)
//   node --env-file=.env scripts/live-check-statements.mjs --sweep    cleanup check only (an upload with no extraction job)
// It uploads data/statements/BOR-09_2026-Q3.pdf (3 synthetic pages, about 75 LlamaCloud credits) through the same
// server code the live site runs, then checks that the job and the file are gone from LlamaCloud, that the sealed
// review copy confirms and runs the covenant tests, and that the cleanup sweep can read LlamaCloud's listings.
// The key is never printed.
import fs from 'node:fs/promises';
import {createServer} from '../server.js';
import {randomUUID} from 'node:crypto';
import {LLAMA_BASE,UPLOAD_PREFIX,sweepUploads,uploadFile} from '../lib/statements.js';

const key=process.env.LLAMA_CLOUD_API_KEY;
if(!key){console.error('Set LLAMA_CLOUD_API_KEY (for example in .env, then run with node --env-file=.env).');process.exit(2);}
let fails=0;const ok=(c,m)=>{console.log((c?'PASS ':'FAIL ')+m);if(!c)fails++;};
const llama=async(path)=>{const u=new URL(path,LLAMA_BASE);if(process.env.LLAMA_CLOUD_PROJECT_ID)u.searchParams.set('project_id',process.env.LLAMA_CLOUD_PROJECT_ID);
 const r=await fetch(u,{headers:{Authorization:`Bearer ${key}`,accept:'application/json'}});return {status:r.status,body:r.ok?await r.json().catch(()=>null):null};};

// --sweep: proves the cleanup understands LlamaCloud's file list. Uploads a tiny PDF under the public-upload prefix
// with no extract job (an abandoned upload), sweeps with no age threshold, then asks LlamaCloud for that file.
// Run it on a project with no live visitors: with no threshold, every covwatch-upload- file in it is deleted.
if(process.argv.includes('--sweep')){
 try{
  const pdf=await fs.readFile(new URL('../tests/fixtures/policy-text.pdf',import.meta.url));
  const id=await uploadFile(pdf,'sweep-check.pdf',{uploadName:`${UPLOAD_PREFIX}${randomUUID()}.pdf`});
  const before=await llama(`/api/v1/beta/files/${id}`);ok(before.status===200,`abandoned test upload created (file GET answers ${before.status})`);
  const r=await sweepUploads({olderThanMs:-5*60_000});
  ok(r.files>=1&&r.failed===0,`sweep found and deleted ${r.files} abandoned upload(s), ${r.jobs} job(s), ${r.failed} failure(s)`);
  const after=await llama(`/api/v1/beta/files/${id}`);ok(after.status===404,`LlamaCloud no longer has the test upload (file GET answers ${after.status})`);
 }catch(e){ok(false,e.message);}
 console.log(fails?`\n${fails} check(s) failed`:'\nCleanup check passed: the sweep reads LlamaCloud\'s file list and deletes abandoned uploads');process.exit(fails?1:0);
}
const s=createServer();await new Promise(r=>s.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${s.address().port}`;
const post=(p,b)=>fetch(base+p,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)}).then(async r=>[r.status,await r.json()]);
try{
 const pdf=(await fs.readFile(new URL('../data/statements/BOR-09_2026-Q3.pdf',import.meta.url))).toString('base64');
 const t0=Date.now();
 const [st,started]=await post('/api/statements/extract',{filename:'BOR-09_2026-Q3.pdf',base64:pdf});
 ok(st===202,`upload accepted (${st}${started.error?': '+started.error:''})`);if(st!==202)throw Error('stop');
 console.log(`INFO job ${started.job_id}, ${started.pages} pages`);
 let job;for(let i=0;i<100;i++){const r=await fetch(`${base}/api/statements/job?id=${encodeURIComponent(started.job_id)}&name=BOR-09_2026-Q3.pdf`);job=await r.json();
  if(r.status!==200){ok(false,`polling: ${r.status} ${job.error}`);throw Error('stop');}
  if(job.status!=='pending')break;await new Promise(r=>setTimeout(r,3000));}
 ok(job.status==='completed',`extraction finished: ${job.status} after ${Math.round((Date.now()-t0)/1000)} s${job.error?' ('+job.error+')':''}`);if(job.status!=='completed')throw Error('stop');
 ok(job.items?.length===96,`review list has ${job.items?.length} values (96 expected for this PDF)`);
 ok(job.deleted_from_llamacloud===true,'server reports the job and file deleted from LlamaCloud');
 const gone=await llama(`/api/v2/extract/${started.job_id}`);ok(gone.status===404,`LlamaCloud no longer has the job (GET answers ${gone.status})`);
 const files=await llama('/api/v1/beta/files');const list=Array.isArray(files.body)?files.body:files.body?.items||[];
 const recent=list.filter(f=>f?.name?.startsWith(UPLOAD_PREFIX)&&Date.now()-Date.parse(f.created_at||f.last_modified_at||0)<15*60_000);
 ok(files.status===200&&recent.length===0,`LlamaCloud file list (${files.status}) has no upload from this run (${recent.length} found)`);
 const all=job.items.filter(i=>i.confirmable).map(i=>i.id);
 const [cs,c]=await post('/api/statements/confirm',{extraction:job.extraction,name:'BOR-09_2026-Q3.pdf',confirmed:all});
 ok(cs===200&&c.blocked===false&&c.engine?.record_id==='COV-09-3',`sealed copy confirms and runs the covenant tests (${cs}, blocked ${c.blocked})`);
 try{const r=await sweepUploads();ok(true,`sweep reads LlamaCloud's listings (deleted ${r.files} files and ${r.jobs} jobs older than 30 minutes, ${r.failed} failures)`);}
 catch(e){ok(false,'sweep: '+e.message);}
}catch(e){if(e.message!=='stop')ok(false,e.message);}
finally{s.close();}
console.log(fails?`\n${fails} check(s) failed`:'\nAll live checks passed');process.exit(fails?1:0);
