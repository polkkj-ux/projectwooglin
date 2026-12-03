// Upload and request size limits: the one place they are defined (post1 Task 4).
// server.js and lib/statements-routes.js enforce them; api/index.js (Vercel) runs the same handleRequest.
// public/app.html and public/statements.html copy LIMITS into UPLOAD_LIMITS for the hint text and the
// browser-side pre-check; tests/limits.test.js fails if those copies drift from these values.
//
// Vercel rejects request bodies over 4.5 MB with its own 413 before our code runs
// (https://vercel.com/docs/functions/limitations#request-body-size), so every body limit sits below it.
// Files travel base64-encoded inside JSON, which makes them about 4/3 larger on the wire.
// The largest sample files are 21 KB (data/statements/BOR-01_2026-Q3.pdf) and 11 KB
// (data/team/loan_covenants_extended.csv), so these limits leave room for real statements.
export const LIMITS={
 json:100_000,   // a plain JSON request with no file in it (cure plan, statement confirmation)
 text:1_000_000, // one CSV or one policy text file
 pdf:3_000_000,  // one statement or policy PDF
};
// Pages in one statement PDF sent to LlamaCloud. Each page costs about 25 credits (agentic extract 15 + parse 10)
// of the free plan's 10,000 a month, so 6 pages caps one upload at about 150 credits. The samples have 3 pages.
export const STATEMENT_MAX_PAGES=6;
export const VERCEL_BODY_LIMIT=4_500_000;
// The most a request may carry, per kind of route.
export const BODY={
 json:LIMITS.json,
 data:2*LIMITS.text+LIMITS.json,               // a CSV plus a policy text plus settings
 pdf:Math.ceil(LIMITS.pdf/3)*4+LIMITS.json,    // one base64 PDF plus its filename: 4.1 MB
};

export class HttpError extends Error{constructor(status,message){super(message);this.status=status;}}

// 1_000_000 -> "1 MB", 1_000_001 -> "1.01 MB", 100_000 -> "100 KB". Sizes round up so an
// over-limit file never reads as equal to the limit.
export const fmtSize=n=>n<1_000_000?`${Math.ceil(n/1_000)} KB`:`${Math.ceil(n/10_000)/100} MB`;

// What a 413 says when a whole request is too big, per kind of route (see readBody).
const fromBase64=n=>n*3/4;
export const BODY_OPTS={
 data:{label:`CSV and policy text up to ${fmtSize(LIMITS.text)} each.`},
 statement:{label:`Statements up to ${fmtSize(LIMITS.pdf)}.`,fileBytes:fromBase64},
 policy:{label:`Policy files up to ${fmtSize(LIMITS.text)} as text or ${fmtSize(LIMITS.pdf)} as PDF.`,fileBytes:fromBase64},
};

const PDF_HEADER='%PDF-';
const utf8=new TextDecoder('utf-8',{fatal:true});

// A file sent as base64: check the type by name and content, the size against its limit.
// kind 'statement': PDF only. kind 'policy': TXT (1 MB, valid UTF-8) or PDF (3 MB).
export function checkUpload(bytes,filename,kind){
 const ext=/\.(pdf|txt)$/i.exec(filename)?.[1].toLowerCase();
 if(kind==='statement'&&ext!=='pdf')throw new HttpError(415,'Statements must be a PDF.');
 if(kind==='policy'&&!ext)throw new HttpError(415,'Use a PDF or TXT policy.');
 if(!bytes.length)throw new HttpError(400,'The file is empty.');
 const max=ext==='pdf'?LIMITS.pdf:LIMITS.text;
 const label=kind==='statement'?'Statements':ext==='pdf'?'Policy PDFs':'Policy text files';
 if(bytes.length>max)throw new HttpError(413,`${label} up to ${fmtSize(max)}. This file is ${fmtSize(bytes.length)}.`);
 if(ext==='pdf'&&bytes.subarray(0,PDF_HEADER.length).toString('latin1')!==PDF_HEADER)throw new HttpError(415,'This file is not a PDF: it does not start with a PDF header.');
 if(ext==='txt'){let ok=true;try{ok=!utf8.decode(bytes).includes('\u0000');}catch{ok=false;}
  if(!ok)throw new HttpError(415,'This is not a plain-text file. Save the policy as UTF-8 text (.txt), or upload the PDF.');}
}

// A CSV or policy sent as a JSON string (POST /api/covenants, /api/recommend, /api/reporting, /api/callprep).
// Non-strings and empty strings are left to each route's own validation.
export function checkTextField(value,kind){
 if(typeof value!=='string')return;
 const n=Buffer.byteLength(value,'utf8');
 const label=kind==='policy'?'Policy text':'CSV files';
 if(n>LIMITS.text)throw new HttpError(413,`${label} up to ${fmtSize(LIMITS.text)}. This file is ${fmtSize(n)}.`);
 if(value.includes('\u0000'))throw new HttpError(415,kind==='policy'?'The policy is not plain text.':'This is not a plain-text CSV file. In Excel, use File, Save As, CSV.');
}

// Read a JSON body, stopping as soon as it passes `limit` bytes: a declared Content-Length over the
// limit is refused before anything is read, and a streamed body stops being stored once it passes.
// `label` names the limit for the person who sent it, e.g. "Statements up to 3 MB."
// `fileBytes` turns a body size into an approximate file size for the message (base64 bodies are 4/3 larger).
export function readBody(req,limit=BODY.json,{label=`Requests up to ${fmtSize(limit)}.`,fileBytes=n=>n}={}){
 const tooLarge=n=>new HttpError(413,n?`${label} This file is about ${fmtSize(fileBytes(n))}.`:`${label} This file is larger than that.`);
 const declared=Number(req.headers['content-length']);
 if(Number.isFinite(declared)&&declared>limit)return Promise.reject(tooLarge(declared));
 return new Promise((ok,no)=>{
  let size=0,chunks=[],done=false;
  req.on('data',c=>{if(done)return;size+=c.length;if(size>limit){done=true;chunks=null;no(tooLarge(null));return;}chunks.push(c);});
  req.on('end',()=>{if(done)return;done=true;const t=Buffer.concat(chunks).toString();
   try{ok(JSON.parse(t||'{}'));}catch{no(new HttpError(400,'The request body is not valid JSON.'));}});
  req.on('error',e=>{if(!done){done=true;no(e);}});
 });
}
