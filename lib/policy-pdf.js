// Policy PDF -> plain text, on this server: no external service and no key.
//  - Pages with a text layer are read with pdf.js (Mozilla).
//  - Pages that are only a picture (a scan) are drawn at 200 dpi and read with Tesseract OCR (English).
// Wrapped lines are joined back into sentences, because the covenant engine cites whole sentences and
// treats a line break as a sentence end. The user still reviews and can edit the text before it is used.
// Used by POST /api/policy/parse. Statements are a separate path (LlamaExtract, lib/statements.js).
import path from 'node:path';import {fileURLToPath,pathToFileURL} from 'node:url';
import {getDocument,OPS} from 'pdfjs-dist/legacy/build/pdf.mjs';
// Loading the worker module here runs pdf.js in this process, and lets Vercel's bundler see the file.
import 'pdfjs-dist/legacy/build/pdf.worker.mjs';
import {createWorker} from 'tesseract.js';
import {createCanvas} from '@napi-rs/canvas';
import {HttpError} from './limits.js';

export const PDF_LIMITS={
 pages:300,        // pages read in one PDF
 ocrPages:10,      // scanned pages OCR'd in one upload. Measured: 0.7 s for a short page, 2.5 s for a dense
                   // 40-line page, on a fast machine; a Vercel function's CPU is likely slower.
 ocrMs:20_000,     // OCR time budget, inside the Vercel function's 30 s limit (vercel.json)
 dpi:200,          // scan rendering resolution
 maxSide:3_400,    // pixel cap on a rendered page's longer side (a letter page at 200 dpi is 2,200)
 layerChars:200,   // a page with an image and fewer text-layer characters than this is OCR'd
};

// Found from pdf.js's own entry file, which is always bundled. (package.json files are not shipped to Vercel;
// the fonts, wasm and OCR language data are listed in vercel.json includeFiles.)
const PDFJS=path.resolve(path.dirname(fileURLToPath(import.meta.resolve('pdfjs-dist/legacy/build/pdf.mjs'))),'..','..');
const LANG=path.join(path.dirname(PDFJS),'@tesseract.js-data','eng','4.0.0_best_int');
const asDir=p=>pathToFileURL(p).href+'/';
const IMAGE_OPS=new Set([OPS.paintImageXObject,OPS.paintInlineImageXObject,OPS.paintImageMaskXObject,OPS.paintImageXObjectRepeat]);

// Join wrapped lines into sentences. A line ends a paragraph when it ends with . : ; ? ! or ), is a heading
// (no lower-case letters), or is clearly short; otherwise the next line continues it. A trailing hyphen
// joins without a space ("twelve-" + "month"). Blank lines stay paragraph breaks.
export function reflow(text){
 const paras=[];
 for(const block of text.replace(/\r\n?/g,'\n').split(/\n\s*\n/)){
  const lines=block.split('\n').map(l=>l.replace(/[ \t\u00a0]+/g,' ').trim()).filter(Boolean);
  if(!lines.length)continue;
  const long=Math.max(...lines.map(l=>l.length));let cur='';const out=[];
  lines.forEach((l,i)=>{
   cur=!cur?l:/-$/.test(cur)?cur+l:cur+' '+l;
   const ends=/[.:;?!)]["”’]?$/.test(l)||!/[a-z]/.test(l)||l.length<0.6*long||i===lines.length-1;
   if(ends){out.push(cur);cur='';}
  });
  paras.push(out.join('\n'));
 }
 return paras.join('\n\n');
}

// The text layer of one page as lines, using the item positions (a new line when the baseline moves).
function layerText(tc){
 let out='',y=null;
 for(const it of tc.items){
  if(typeof it.str!=='string')continue;
  const iy=it.transform?.[5];
  if(y!==null&&iy!==undefined&&Math.abs(iy-y)>2&&!out.endsWith('\n'))out+='\n';
  out+=it.str;if(it.hasEOL)out+='\n';
  if(iy!==undefined)y=iy;
 }
 return out;
}

const chars=s=>s.replace(/\s/g,'').length;

export async function pdfToText(bytes,{limits=PDF_LIMITS,now=Date.now}={}){
 let task,doc;
 try{task=getDocument({data:new Uint8Array(bytes),isEvalSupported:false,useSystemFonts:false,
  standardFontDataUrl:asDir(path.join(PDFJS,'standard_fonts')),wasmUrl:asDir(path.join(PDFJS,'wasm')),verbosity:0});doc=await task.promise;}
 catch(e){
  if(e?.name==='PasswordException')throw new HttpError(422,'This PDF is password-protected. Remove the password, or upload the policy as a .txt file.');
  throw new HttpError(415,'This file could not be read as a PDF. Upload a different PDF, or the policy as a .txt file.');
 }
 try{
  if(doc.numPages>limits.pages)throw new HttpError(422,`This PDF has ${doc.numPages} pages; policy PDFs can have up to ${limits.pages}. Upload the covenant section, or the policy as a .txt file.`);
  // First pass: the text layer of every page, and which pages are pictures that need OCR.
  const pages=[];
  for(let i=1;i<=doc.numPages;i++){
   const pg=await doc.getPage(i);const text=layerText(await pg.getTextContent());
   const ops=await pg.getOperatorList();const image=ops.fnArray.some(f=>IMAGE_OPS.has(f));
   pages.push({pg,text,ocr:image&&chars(text)<limits.layerChars});
  }
  const scan=pages.filter(p=>p.ocr);
  if(scan.length>limits.ocrPages)throw new HttpError(422,`This PDF has ${scan.length} scanned pages; this server reads up to ${limits.ocrPages} scanned pages per upload. Upload the covenant section on its own, a PDF with selectable text, or the policy as a .txt file.`);
  // Second pass: OCR the scanned pages.
  const ocr={pages:[],confidence:null};
  if(scan.length){
   const start=now();
   const worker=await createWorker('eng',1,{langPath:LANG,gzip:true,cacheMethod:'none',logger:()=>{}});
   try{
    for(const p of scan){
     if(now()-start>limits.ocrMs)throw new HttpError(422,`Reading the scanned pages took too long (over ${limits.ocrMs/1000} s). Upload fewer pages, a PDF with selectable text, or the policy as a .txt file.`);
     const v1=p.pg.getViewport({scale:1}),scale=Math.min(limits.dpi/72,limits.maxSide/Math.max(v1.width,v1.height));
     const vp=p.pg.getViewport({scale}),cv=createCanvas(Math.ceil(vp.width),Math.ceil(vp.height));const ctx=cv.getContext('2d');
     ctx.fillStyle='#ffffff';ctx.fillRect(0,0,cv.width,cv.height);
     await p.pg.render({canvasContext:ctx,viewport:vp,canvas:cv}).promise;
     const r=await worker.recognize(await cv.encode('png'));
     if(chars(r.data.text)>chars(p.text)){p.text=r.data.text;ocr.pages.push(p.pg.pageNumber);
      const c=Math.round(r.data.confidence);ocr.confidence=ocr.confidence===null?c:Math.min(ocr.confidence,c);}
    }
   }finally{await worker.terminate();}
  }
  const text=pages.map(p=>reflow(p.text)).filter(Boolean).join('\n\n');
  if(!chars(text))throw new HttpError(422,'No text was found in this PDF, even with OCR. Upload a clearer scan, a PDF with selectable text, or the policy as a .txt file.');
  return {text,pages:doc.numPages,ocr_pages:ocr.pages,ocr_confidence:ocr.confidence};
 }finally{await task.destroy();}
}
