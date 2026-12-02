// Policy PDFs read on this server: pdf.js for text pages, Tesseract OCR for scanned pages (lib/policy-pdf.js).
// Fixtures come from scripts/make-policy-pdf-fixtures.py (synthetic; the organizer policy's sentences).
import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';
import {pdfToText,reflow,PDF_LIMITS} from '../lib/policy-pdf.js';
import {monitorCovenants} from '../lib/covenants.js';import {parseCSV} from '../lib/csv.js';import {verifyCitation} from '../lib/citations.js';
import {createServer} from '../server.js';import {HttpError} from '../lib/limits.js';

const fx=n=>fs.readFile(new URL('fixtures/'+n,import.meta.url));
const rows=parseCSV(await fs.readFile(new URL('../data/loan_covenants.csv',import.meta.url),'utf8'));
const LEV='Leverage is gross debt divided by trailing twelve-month EBITDA, maximum 3.00.';
const DSCR='DSCR is trailing twelve-month available cash flow divided by trailing twelve-month debt service, minimum 1.20.';
// The extracted text must give the engine both definitions as whole sentences, with no false threshold warnings.
function citesBoth(text,name){
 const m=monitorCovenants(rows,text,{sourceDocument:name});
 assert.equal(m.policy.definitions.leverage.quote,LEV);assert.equal(m.policy.definitions.dscr.quote,DSCR);
 for(const k of ['leverage','dscr'])assert.ok(verifyCitation(text,m.policy.definitions[k]),`${k} quote sits at its offsets`);
 assert.deepEqual(m.policy.warnings,[]);
}

test('reflow: wrapped lines become sentences; headings, short lines, sentence ends and blank lines still break',()=>{
 assert.equal(reflow('DSCR is trailing twelve-month available cash flow divided by trailing\ntwelve-month debt service, minimum 1.20.'),DSCR);
 assert.equal(reflow('FICTIONAL LOAN POLICY\nLeverage is gross debt divided by trailing twelve-\nmonth EBITDA, maximum 3.00.\nNext sentence here.'),
  'FICTIONAL LOAN POLICY\nLeverage is gross debt divided by trailing twelve-month EBITDA, maximum 3.00.\nNext sentence here.');
 assert.equal(reflow('Section 6.1 Financial covenants\nThe borrower shall maintain a leverage ratio of no more than 3.00 to 1.00 at the end of\neach fiscal quarter.\n\nPage 3'),
  'Section 6.1 Financial covenants\nThe borrower shall maintain a leverage ratio of no more than 3.00 to 1.00 at the end of each fiscal quarter.\n\nPage 3');
 assert.equal(reflow('  spaced\t out   words  '),'spaced out words');assert.equal(reflow('\n\n'),'');
});

test('a text PDF is read from its text layer, with no OCR',async()=>{
 const r=await pdfToText(await fx('policy-text.pdf'));
 assert.equal(r.pages,2);assert.deepEqual(r.ocr_pages,[]);assert.equal(r.ocr_confidence,null);
 assert.match(r.text,/Annual statements are due within 120 days after fiscal year end\./);
 citesBoth(r.text,'policy-text.pdf');
});

test('a scanned PDF (pages are only images) is read by OCR, and the engine cites the same sentences',async()=>{
 const r=await pdfToText(await fx('policy-scanned.pdf'));
 assert.equal(r.pages,2);assert.deepEqual(r.ocr_pages,[1,2]);assert.ok(r.ocr_confidence>=80,`confidence ${r.ocr_confidence}`);
 citesBoth(r.text,'policy-scanned.pdf');
});

test('a mixed PDF: OCR only on the scanned page',async()=>{
 const r=await pdfToText(await fx('policy-mixed.pdf'));
 assert.deepEqual(r.ocr_pages,[2]);citesBoth(r.text,'policy-mixed.pdf');
 assert.match(r.text,/The borrower delivers quarterly financial statements within 45 days after each quarter end/);
});

test('limits: too many pages, too many scanned pages, and the OCR time budget give a clear 422',async()=>{
 const scan=await fx('policy-scanned.pdf');
 const err=async(p,re)=>{await assert.rejects(p,e=>e instanceof HttpError&&e.status===422&&re.test(e.message));};
 await err(pdfToText(scan,{limits:{...PDF_LIMITS,pages:1}}),/has 2 pages; policy PDFs can have up to 1\./);
 await err(pdfToText(scan,{limits:{...PDF_LIMITS,ocrPages:1}}),/has 2 scanned pages; this server reads up to 1 scanned pages/);
 let t=0;await err(pdfToText(scan,{now:()=>(t+=30_000)}),/took too long \(over 20 s\)/);
 assert.ok(PDF_LIMITS.ocrMs<30_000,'the OCR budget fits inside the Vercel function limit');
 const app=await fs.readFile(new URL('../public/app.html',import.meta.url),'utf8');
 assert.ok(app.includes(`up to ${PDF_LIMITS.ocrPages} scanned pages`),'the upload help states the same OCR page cap');
 const vercel=JSON.parse(await fs.readFile(new URL('../vercel.json',import.meta.url),'utf8'));
 assert.ok(vercel.functions['api/index.js'].maxDuration*1000>PDF_LIMITS.ocrMs+5_000);
});

test('POST /api/policy/parse: PDFs come back as text with OCR details; locked, blank and broken PDFs are refused clearly',async()=>{
 const s=createServer();await new Promise(r=>s.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${s.address().port}`;
 const post=async(name,bytes)=>{const r=await fetch(base+'/api/policy/parse',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({filename:name,base64:bytes.toString('base64')})});return [r.status,await r.json()];};
 const key=process.env.LLAMA_CLOUD_API_KEY;delete process.env.LLAMA_CLOUD_API_KEY;
 try{
  const [st,j]=await post('agreement.pdf',await fx('policy-mixed.pdf'));
  assert.equal(st,200);assert.deepEqual(Object.keys(j).sort(),['ocr_confidence','ocr_pages','pages','source','status','text']);
  assert.equal(j.status,'completed');assert.equal(j.source,'pdf');assert.deepEqual(j.ocr_pages,[2]);citesBoth(j.text,'agreement.pdf');
  let [c,e]=await post('locked.pdf',await fx('policy-locked.pdf'));assert.equal(c,422);assert.match(e.error,/password-protected/);
  [c,e]=await post('blank.pdf',await fx('policy-blank-scan.pdf'));assert.equal(c,422);assert.match(e.error,/No text was found in this PDF, even with OCR/);
  const cut=(await fx('policy-text.pdf')).subarray(0,400);[c,e]=await post('cut.pdf',cut);assert.equal(c,415);assert.match(e.error,/could not be read as a PDF/);
 }finally{if(key)process.env.LLAMA_CLOUD_API_KEY=key;s.close();}
});
