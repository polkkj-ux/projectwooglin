// HTTP routes for borrower-statement extraction (server.js delegates /api/statements/* and /statements here).
// LlamaExtract only reads the PDF; every figure returned below is computed by lib/statements.js on the server.
// The browser sends which values the analyst confirmed, never the numbers themselves.
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseCSV} from './csv.js';
import {validateDocument} from './documents.js';
import {randomUUID} from 'node:crypto';
import {BODY,BODY_OPTS,HttpError,STATEMENT_MAX_PAGES,checkUpload} from './limits.js';
import {startExtract,getExtractJob,jobStatus,normalizeExtraction,computeStatement,loadDefinitions,parseStatementName,EXTRACT_CONFIG,
 deleteExtraction,sweepUploads,UPLOAD_PREFIX} from './statements.js';
import {seal,unseal} from './extraction-token.js';
import {pdfPageCount} from './pdf-pages.js';

const ROOT=new URL('../',import.meta.url);
const rd=n=>fs.readFile(new URL(n,ROOT),'utf8');
const savedDir=()=>process.env.STATEMENTS_SAVED_DIR||fileURLToPath(new URL('data/statements/',ROOT));
const SAVED_NAME=/^[A-Za-z0-9_-]{1,80}$/;
const ITEM_ID=/^\d{4}-Q[1-4]:[a-z_]{1,40}$/;
const keySet=()=>Boolean(process.env.LLAMA_CLOUD_API_KEY);
const NO_KEY='Statement extraction is not enabled on this server (LLAMA_CLOUD_API_KEY is not set). Saved extractions are still available under GET /api/statements/saved.';
// LlamaCloud answers 402 when the plan's credits are used up (new jobs pause until the monthly reset).
export const QUOTA_MSG='Statement reading is paused: this demo has used its free LlamaCloud allowance for the month. It resets at the start of next month. The saved extractions still work.';
export const BUSY_MSG='LlamaCloud is busy right now. Try again in a minute.';
// Map a LlamaCloud failure to a status and message a visitor can act on.
const upstreamError=e=>e?.status===402?[503,QUOTA_MSG]:e?.status===429?[503,BUSY_MSG]:[502,`LlamaCloud could not complete the request (${e?.status?'HTTP '+e.status:e?.message||'no response'}).`];
// Best effort, bounded: never delays an upload by more than a few seconds, never fails it.
const sweepQuietly=()=>Promise.race([sweepUploads().catch(()=>null),new Promise(r=>setTimeout(r,8000,null))]);

async function context(){
 return {csvRows:parseCSV(await rd('data/team/loan_covenants_extended.csv')),definitionsText:await loadDefinitions(),
  policyText:await rd('data/documents/loan-policy.txt'),addendumText:await rd('data/team/covenant-policy-addendum.txt')};
}
// Which borrower and quarter: explicit parameters first, then the PDF name (BOR-09_2026-Q3.pdf). A visitor's own
// statements (any other name) are labelled UPLOAD and reviewed for the latest quarter the extraction found.
function identify({name,borrower_id,period},extraction){
 const fromName=parseStatementName(name)||{};
 const latest=Object.keys(extraction?.quarters||{}).sort().pop();
 const b=borrower_id||fromName.borrower_id||'UPLOAD',p=period||fromName.period||latest;
 if(!p)throw Error('No quarterly column was found in this PDF, so there is no quarter to review.');
 return {borrower_id:b,period:p};
}
async function review(job,{name,borrower_id,period,confirmed=[],eye_checked=[],synthetic,settings}){
 const n=normalizeExtraction(job),id=identify({name,borrower_id,period},n);
 const r=computeStatement(n,{...id,source_document:name||'',confirmed,eye_checked,synthetic,settings,...await context()});
 return r;
}
async function readSaved(name){
 if(typeof name!=='string'||!SAVED_NAME.test(name))throw Error('Saved extraction name must be letters, digits, - or _');
 let j;try{j=JSON.parse(await fs.readFile(path.join(savedDir(),name+'.extracted.json'),'utf8'));}catch(e){if(e.code==='ENOENT')return null;throw Error('Saved extraction could not be read');}
 return j;
}
const savedSummary=(name,j)=>({name,pdf:j.pdf??null,pdf_sha256:j.pdf_sha256??null,extracted_at:j.extracted_at??null,
 configuration:j.configuration?{tier:j.configuration.tier??null,version:j.configuration.version??null,cite_sources:j.configuration.cite_sources??null,confidence_scores:j.configuration.confidence_scores??null}:null,
 synthetic:j.synthetic===true,citation_summary:j.citation_summary??null,...(parseStatementName(j.pdf||name)||{})});
const confirmedList=c=>{
 if(c===undefined)return [];
 if(!Array.isArray(c)||c.length>5000||!c.every(x=>typeof x==='string'&&ITEM_ID.test(x)))throw Error('confirmed must be a list of item ids like "2026-Q3:capex"');
 return c;
};

export async function handleStatements(req,res,{url,send,body,CSP}){
 const p=url.pathname;
 // Review screen, served with the same headers and CSP as /app.
 if(req.method==='GET'&&['/statements','/statements/','/statements.html'].includes(p)){
  let html;try{html=await fs.readFile(new URL('public/statements.html',ROOT));}catch{return send(404,{error:'Not found'});}
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':CSP});return res.end(html);
 }

 // Start a live extraction. Same size, filename and base64 checks as /api/policy/parse.
 if(req.method==='POST'&&p==='/api/statements/extract'){
  const b=await body(req,BODY.pdf,BODY_OPTS.statement);
  if(typeof b.base64!=='string'||!/^[A-Za-z0-9+/]*={0,2}$/.test(b.base64)||typeof b.filename!=='string')throw Error('filename and base64 file required');
  // Type, size and PDF header are checked before the key, so a visitor gets the real reason first.
  const bytes=Buffer.from(b.base64,'base64');checkUpload(bytes,b.filename,'statement');
  if(!keySet())return send(503,{error:NO_KEY});
  validateDocument(bytes,b.filename);
  // Pages are counted before anything is sent: LlamaCloud charges per page.
  const pages=await pdfPageCount(bytes);
  if(pages>STATEMENT_MAX_PAGES)throw new HttpError(422,`Statement PDFs can have up to ${STATEMENT_MAX_PAGES} pages here; this one has ${pages}. Upload only the pages with the quarterly statements.`);
  await sweepQuietly(); // clear out abandoned uploads first
  let r;try{r=await startExtract(bytes,b.filename,{uploadName:`${UPLOAD_PREFIX}${randomUUID()}.pdf`});}
  catch(e){const [code,error]=upstreamError(e);return send(code,{error});}
  return send(202,{status:'pending',job_id:r.job_id,name:b.filename,pages,...(parseStatementName(b.filename)||{})});
 }
 // Poll a live job. When complete, returns the review list, computed inputs and tie-outs (nothing confirmed yet).
 if(req.method==='GET'&&p==='/api/statements/job'){
  const id=url.searchParams.get('id');if(!id||!/^[A-Za-z0-9_-]{1,100}$/.test(id))throw Error('id (extract job id) required');
  if(!keySet())return send(503,{error:NO_KEY});
  let job;try{job=await getExtractJob(id);}
  catch(e){if(e?.status===404)return send(410,{error:'This extraction has already been read and deleted from LlamaCloud. Upload the PDF again to review it.'});
   const [code,error]=upstreamError(e);return send(code,{error});}
  const status=jobStatus(job);
  if(status==='pending')return send(200,{status,job_id:id});
  // Finished: build the review, then delete the job and its file from LlamaCloud straight away. The browser gets
  // a sealed copy of the values for the confirmation step, so nothing of the visitor's stays with LlamaCloud.
  const q=k=>url.searchParams.get(k)||undefined;
  let out;
  try{out=status==='failed'?{status,job_id:id,error:job.error_message||'Extraction failed'}
   :{status,job_id:id,...await review(job,{name:q('name'),borrower_id:q('borrower_id'),period:q('period'),synthetic:'unknown'}),extraction:seal(job)};}
  finally{const deleted=await deleteExtraction({...job,id});if(out)out.deleted_from_llamacloud=deleted.job&&deleted.file!==false;}
  return send(200,out);
 }
 // Analyst confirmation: the server reloads the extraction itself and computes the row, tie-outs and engine result.
 if(req.method==='POST'&&p==='/api/statements/confirm'){
  // confirmed: values backed by quoted text or a passing tie-out. checked_on_page: location-only values the analyst
  // checked by eye on the cited page (accepted only where no tie-out covers or contradicts them).
  const b=await body(req);const confirmed=confirmedList(b.confirmed),eye_checked=confirmedList(b.checked_on_page);
  const opt={borrower_id:b.borrower_id,period:b.period,confirmed,eye_checked,settings:b.settings};
  if(typeof b.saved==='string'){
   const j=await readSaved(b.saved);if(!j)return send(404,{error:`No saved extraction named ${b.saved}`});
   return send(200,await review(j,{...opt,name:j.pdf||b.saved,synthetic:j.synthetic===true?'true':'unknown'}));
  }
  // A live extraction: the sealed copy returned with the finished job (the job itself is already deleted).
  if(typeof b.extraction==='string'){
   if(!keySet())return send(503,{error:NO_KEY});
   return send(200,await review(unseal(b.extraction),{...opt,name:typeof b.name==='string'?b.name:undefined,synthetic:'unknown'}));
  }
  if(typeof b.job_id==='string')return send(410,{error:'Live extractions are deleted from LlamaCloud once read. Confirm with the review copy (extraction) returned by /api/statements/job.'});
  throw Error('Pass saved (a saved extraction name) or extraction (the review copy of a live extraction)');
 }
 // Daily cleanup (vercel.json crons): deletes abandoned public uploads from LlamaCloud. Vercel sends
 // "Authorization: Bearer <CRON_SECRET>"; without CRON_SECRET set, the route does not exist.
 if(req.method==='GET'&&p==='/api/statements/cleanup'){
  const want=process.env.CRON_SECRET;
  if(!want||req.headers.authorization!==`Bearer ${want}`)return send(404,{error:'Statements route not found'});
  if(!keySet())return send(200,{ok:true,skipped:'no LlamaCloud key'});
  try{return send(200,{ok:true,...await sweepUploads()});}catch(e){const [code,error]=upstreamError(e);return send(code,{error});}
 }
 // Saved extractions (data/statements/*.extracted.json), for when no key is configured.
 if(req.method==='GET'&&p==='/api/statements/saved'){
  const name=url.searchParams.get('name');
  if(name){const j=await readSaved(name);if(!j)return send(404,{error:`No saved extraction named ${name}`});
   return send(200,{saved:savedSummary(name,j),...await review(j,{name:j.pdf||name,synthetic:j.synthetic===true?'true':'unknown'})});}
  let files=[];try{files=(await fs.readdir(savedDir())).filter(f=>/^[A-Za-z0-9_-]{1,80}\.extracted\.json$/.test(f)).sort();}catch{}
  const saved=[];for(const f of files){const n=f.replace(/\.extracted\.json$/,'');try{saved.push(savedSummary(n,await readSaved(n)));}catch{saved.push({name:n,error:'unreadable'});}}
  return send(200,{llama_configured:keySet(),max_pages:STATEMENT_MAX_PAGES,configuration:{tier:EXTRACT_CONFIG.tier,version:EXTRACT_CONFIG.version},saved});
 }
 return send(404,{error:'Statements route not found'});
}
