// Checks the policy-PDF stack on this machine one step at a time, and names the step that fails or stalls:
//   node scripts/check-ocr.mjs
// Steps: pdf.js loads; it reads a text PDF; the canvas package loads and draws; pdf.js draws a scanned page;
// Tesseract starts with the bundled English data; it reads that page; then the whole path (lib/policy-pdf.js).
import fs from 'node:fs/promises';import path from 'node:path';import {fileURLToPath} from 'node:url';

const LIMIT=60_000;const fx=n=>fs.readFile(new URL('../tests/fixtures/'+n,import.meta.url));
console.log(`node ${process.version}, ${process.platform} ${process.arch}`);
let step=0;
async function run(name,f){
 step++;const t=Date.now();process.stdout.write(`${step}. ${name} ... `);
 let timer;const stall=new Promise((_,no)=>{timer=setTimeout(()=>no(Error(`STALLED: no result after ${LIMIT/1000} s`)),LIMIT);});
 try{const r=await Promise.race([f(),stall]);console.log(`ok (${Date.now()-t} ms)${r?' '+r:''}`);return r;}
 catch(e){console.log(`FAILED (${Date.now()-t} ms)\n   ${e?.stack||e}`);console.log(`\nStopped at step ${step}: ${name}`);process.exit(1);}
 finally{clearTimeout(timer);}
}
let pdfjs,canvasMod,png,worker;
await run('load pdf.js',async()=>{pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');await import('pdfjs-dist/legacy/build/pdf.worker.mjs');return 'version '+pdfjs.version;});
await run('read the text PDF (policy-text.pdf)',async()=>{const d=await pdfjs.getDocument({data:new Uint8Array(await fx('policy-text.pdf')),isEvalSupported:false,verbosity:0}).promise;
 const t=(await (await d.getPage(1)).getTextContent()).items.map(i=>i.str).join(' ');await d.destroy?.();if(!/maximum 3\.00/.test(t))throw Error('text not found');return `${t.length} characters`;});
await run('load the canvas package (@napi-rs/canvas) and draw',async()=>{canvasMod=await import('@napi-rs/canvas');const c=canvasMod.createCanvas(50,50);c.getContext('2d').fillRect(0,0,10,10);return `${(await c.encode('png')).length} byte PNG`;});
await run('draw the scanned page (policy-scanned.pdf, page 1) at 200 dpi',async()=>{
 const pdfjsDir=path.resolve(path.dirname(fileURLToPath(import.meta.resolve('pdfjs-dist/legacy/build/pdf.mjs'))),'..','..');
 const d=await pdfjs.getDocument({data:new Uint8Array(await fx('policy-scanned.pdf')),isEvalSupported:false,verbosity:0,
  standardFontDataUrl:new URL('file:///'+path.join(pdfjsDir,'standard_fonts').replace(/\\/g,'/')+'/').href}).promise;
 const pg=await d.getPage(1),vp=pg.getViewport({scale:200/72}),c=canvasMod.createCanvas(Math.ceil(vp.width),Math.ceil(vp.height));
 const ctx=c.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);await pg.render({canvasContext:ctx,viewport:vp,canvas:c}).promise;
 png=await c.encode('png');return `${c.width}x${c.height}, ${png.length} byte PNG`;});
await run('start Tesseract with the bundled English data',async()=>{const {createWorker}=await import('tesseract.js');
 const pdfjsDir=path.resolve(path.dirname(fileURLToPath(import.meta.resolve('pdfjs-dist/legacy/build/pdf.mjs'))),'..','..');
 const lang=path.join(path.dirname(pdfjsDir),'@tesseract.js-data','eng','4.0.0_best_int');
 await fs.access(path.join(lang,'eng.traineddata.gz'));
 worker=await createWorker('eng',1,{langPath:lang,gzip:true,cacheMethod:'none',logger:()=>{}});return lang;});
await run('OCR the drawn page',async()=>{const r=await worker.recognize(png);if(!/minimum 1\.20/.test(r.data.text))throw Error('expected text not read: '+r.data.text.slice(0,120));return `confidence ${Math.round(r.data.confidence)}`;});
await run('stop Tesseract',async()=>{await worker.terminate();});
await run('whole path: lib/policy-pdf.js on policy-mixed.pdf',async()=>{const {pdfToText}=await import('../lib/policy-pdf.js');const r=await pdfToText(await fx('policy-mixed.pdf'));return `OCR pages ${JSON.stringify(r.ocr_pages)}, confidence ${r.ocr_confidence}`;});
console.log('\nAll steps passed: PDF reading and OCR work on this machine.');process.exit(0);
