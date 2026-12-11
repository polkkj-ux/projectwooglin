import http from 'node:http';
import fs from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {parseCSV} from './lib/csv.js';
import {validateDocument} from './lib/documents.js';
import {BODY,BODY_OPTS,HttpError,VERCEL_BODY_LIMIT,readBody,checkUpload,checkTextField} from './lib/limits.js';
import {monitorCovenants,covenantColumnsError} from './lib/covenants.js';
import {curePlan} from './lib/cure.js';
import {recommendCovenants} from './lib/recommend.js';
import {reportingRoute,callprepRoute} from './lib/lmm-api.js';
// Default monitoring data: the organizer's loan_covenants.csv values plus team-made synthetic FCCR, current ratio
// and revolver columns (scripts/make-extended-fixture.js). Definitions missing from the organizer policy come
// from a team-written synthetic addendum, cited separately.
const DEFAULT_CSV='./data/team/loan_covenants_extended.csv',ADDENDUM='team/covenant-policy-addendum.txt',SAMPLE_STATEMENTS='./data/team/sample-statements.csv';
const rdData=n=>fs.readFile(new URL(n,import.meta.url),'utf8');
// Same policy as vercel.json: inline script/style only, self-hosted fonts and images, API calls to this origin.
export const CSP="default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; font-src 'self'; img-src 'self'; connect-src 'self'; frame-src https://www.youtube-nocookie.com";
const addendum=async()=>[{name:ADDENDUM,text:await rdData('./data/'+ADDENDUM)}];
// Every request body goes through readBody (lib/limits.js): BODY.json unless the route carries files.
const body=(req,limit=BODY.json,opts)=>readBody(req,limit,opts);
// Routes that take a CSV and/or policy text as JSON strings.
const dataBody=async req=>{const b=await body(req,BODY.data,BODY_OPTS.data);if(b&&typeof b==='object'){checkTextField(b.csv,'csv');checkTextField(b.policy,'policy');}return b;};
// One request handler shared by the local server (createServer) and the Vercel function (api/index.js).
export async function handleRequest(req,res){
 const send=(code,data)=>{res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data));};
 try{
  // Local backend only. Reject browser cross-origin calls; no wildcard CORS.
  if(req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)return send(403,{error:'Cross-origin requests disabled'});
  const url=new URL(req.url,'http://localhost');const p=url.pathname;
  if(req.method==='GET'&&p==='/api/health')return send(200,{ok:true,mode:'backend-only',statementExtractionConfigured:Boolean(process.env.LLAMA_CLOUD_API_KEY),note:'Configured does not mean connection verified.'});
  if(req.method==='GET'&&p==='/api/covenants')return send(200,monitorCovenants(parseCSV(await rdData(DEFAULT_CSV)),await rdData('./data/documents/loan-policy.txt'),{supplements:await addendum()}));
  if(req.method==='POST'&&p==='/api/covenants'){const b=await dataBody(req);const rd=n=>fs.readFile(new URL(n,import.meta.url),'utf8');if(b.csv!==undefined&&typeof b.csv!=='string')throw Error('csv must be a string');if(b.policy!==undefined&&(typeof b.policy!=='string'||b.policy.length>2_000_000))throw Error('policy must be text under 2 million characters');if(b.csv!==undefined){const e=covenantColumnsError(b.csv);if(e)return send(400,{error:e});}const csv=b.csv??await rd(DEFAULT_CSV);const rows=parseCSV(csv);if(!rows.length)return send(400,{error:'The CSV has a header row but no data rows.'});const custom=typeof b.policy==='string';return send(200,monitorCovenants(rows,custom?b.policy:await rd('./data/documents/loan-policy.txt'),{sourceDocument:custom?(typeof b.policy_name==='string'&&/^[A-Za-z0-9_. -]{1,100}$/.test(b.policy_name)?b.policy_name:'uploaded-policy'):undefined,supplements:custom?[]:await addendum(),settings:b.settings}));}
  // Covenant Designer: statements CSV in, recommended covenant package out. Stateless; nothing is stored.
  if(req.method==='GET'&&p==='/api/recommend/sample')return send(200,{name:'sample-statements.csv',csv:await rdData(SAMPLE_STATEMENTS)});
  if(req.method==='POST'&&p==='/api/recommend'){const b=await dataBody(req);if(typeof b.csv!=='string')throw Error('csv (the statements file as text) is required');return send(200,recommendCovenants(b.csv,{cushion_pct:b.cushion_pct??undefined,company:b.company??null}));}
  // Cure planner (v11): Gurobi proposes via OPT_URL, the exact engine re-checks; snapshot fallback for GET.
  if(req.method==='GET'&&p==='/api/cure'){const r=await curePlan({borrower:url.searchParams.get('borrower'),period:url.searchParams.get('period')});return send(r.code,r.body);}
  if(req.method==='POST'&&p==='/api/cure'){const b=await body(req);if(b===null||typeof b!=='object'||Array.isArray(b))throw Error('JSON object body required');const r=await curePlan({borrower:b.borrower,period:b.period,overrides:b.overrides,settings:b.settings});return send(r.code,r.body);}
  // Reporting compliance tracker (lower-middle-market): its own route and settings; covenant and cure results are unaffected.
  if(p==='/api/reporting'&&(req.method==='GET'||req.method==='POST')){const r=await reportingRoute(req.method==='POST'?await dataBody(req):{});return send(r.code,r.body);}
  // Relationship manager one-pager: assembled only from the monitor, reporting and cure results.
  if(p==='/api/callprep'&&(req.method==='GET'||req.method==='POST')){const r=await callprepRoute(req.method==='POST'?await dataBody(req):{borrower:url.searchParams.get('borrower'),period:url.searchParams.get('period')});return send(r.code,r.body);}
  // Stateless policy reading (no database, no external service). TXT is returned as-is; a PDF is read on this server:
  // its text layer with pdf.js, and scanned pages with Tesseract OCR (lib/policy-pdf.js). The user reviews the text before use.
  if(req.method==='POST'&&p==='/api/policy/parse'){const b=await body(req,BODY.pdf,BODY_OPTS.policy);if(typeof b.base64!=='string'||!/^[A-Za-z0-9+/]*={0,2}$/.test(b.base64)||typeof b.filename!=='string')throw Error('filename and base64 file required');const bytes=Buffer.from(b.base64,'base64');checkUpload(bytes,b.filename,'policy');validateDocument(bytes,b.filename);if(/\.txt$/i.test(b.filename))return send(200,{status:'completed',text:bytes.toString('utf8')});const {pdfToText}=await import('./lib/policy-pdf.js');return send(200,{status:'completed',source:'pdf',...await pdfToText(bytes)});}
  // Read-only: the bundled sample policy text, so the UI can show cited sentences in context.
  if(req.method==='GET'&&p==='/api/policy')return send(200,{source_document:'documents/loan-policy.txt',text:await rdData('./data/documents/loan-policy.txt'),supplements:await addendum()});
  // Bundled web fonts (Inter and Newsreader, SIL OFL) and landing-page images; served statically by Vercel from public/.
  if(req.method==='GET'&&/^\/fonts\/(inter-(400|500|600)|newsreader-display-300|newsreader-text-400)\.woff$/.test(p)){res.writeHead(200,{'Content-Type':'font/woff','Cache-Control':'public, max-age=31536000, immutable','X-Content-Type-Options':'nosniff'});return res.end(await fs.readFile(new URL('./public'+p,import.meta.url)));}
  if(req.method==='GET'&&p==='/favicon.svg'){res.writeHead(200,{'Content-Type':'image/svg+xml','Cache-Control':'public, max-age=86400','X-Content-Type-Options':'nosniff'});return res.end(await fs.readFile(new URL('./public/favicon.svg',import.meta.url)));}
  // Link-preview card for LinkedIn, X and Slack (og:image in public/index.html).
  if(req.method==='GET'&&p==='/og-image.png'){res.writeHead(200,{'Content-Type':'image/png','Cache-Control':'public, max-age=86400','X-Content-Type-Options':'nosniff'});return res.end(await fs.readFile(new URL('./public/og-image.png',import.meta.url)));}
  const asset=req.method==='GET'&&p.match(/^\/assets\/[a-z0-9-]+(?:@2x)?\.(webp|png|jpg)$/);
  if(asset){try{const b=await fs.readFile(new URL('./public'+p,import.meta.url));res.writeHead(200,{'Content-Type':{webp:'image/webp',png:'image/png',jpg:'image/jpeg'}[asset[1]],'Cache-Control':'public, max-age=3600','X-Content-Type-Options':'nosniff'});return res.end(b);}catch{return send(404,{error:'Not found'});}}
  if(p.startsWith('/api/pip/'))return await (await import('./lib/pip/routes.js')).handlePip(req,res,{url,send}); // PIP prototype (synthetic data)
  if(p.startsWith('/api/statements/')||['/statements','/statements/','/statements.html'].includes(p))return await (await import('./lib/statements-routes.js')).handleStatements(req,res,{url,send,body,CSP}); // Borrower statements: LlamaExtract reads, lib/statements.js calculates
  // Public product page at /, the monitoring application at /app (vercel.json maps /app to public/app.html).
  const page=req.method==='GET'&&({'/':'index.html','/index.html':'index.html','/app':'app.html','/app/':'app.html','/app.html':'app.html','/pip':'pip.html','/pip/':'pip.html','/pip.html':'pip.html'})[p];
  if(page){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':CSP});return res.end(await fs.readFile(new URL('./public/'+page,import.meta.url)));}
  if(!p.startsWith('/api/'))return send(404,{error:'Not found. The product page is at /, the application at /app, the API under /api/.'});
  // Any other /api/* path: a plain 404. (The organizer starter-pack routes and their Supabase sign-in check were removed.)
  return send(404,{error:'Route not found'});
 }catch(error){
  // HttpError carries its own status (413 too large, 415 wrong type); anything else is a 400 with its message, never a stack.
  const code=error instanceof HttpError?error.status:400;
  // A 413 can arrive while the client is still sending. Closing at once makes Windows reset the connection before the
  // client reads the message, so keep reading and discarding (nothing is stored) until the upload ends, then close;
  // anything still sending after 30 s or past 3x Vercel's body limit is cut off.
  if(code===413&&!req.readableEnded){let extra=0;const cut=()=>req.socket?.destroy();const t=setTimeout(cut,30_000);t.unref?.();
   req.on('data',c=>{extra+=c.length;if(extra>3*VERCEL_BODY_LIMIT)cut();});req.once('end',()=>clearTimeout(t));req.once('close',()=>clearTimeout(t));req.resume();}
  send(code,{error:error.message});
 }
}
export function createServer(){return http.createServer(handleRequest);}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){createServer().listen(Number(process.env.PORT)||4180,'127.0.0.1',()=>console.log('Redhawk backend: http://127.0.0.1:'+(process.env.PORT||4180)+'/api/health'));}
