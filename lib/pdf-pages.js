// Page count of a PDF, with pdf.js only (no rendering, no OCR). Used to cap statement uploads before they are
// sent to LlamaCloud, which charges per page.
import {getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs';
import 'pdfjs-dist/legacy/build/pdf.worker.mjs';
import {HttpError} from './limits.js';

export async function pdfPageCount(bytes){
 let task;
 try{task=getDocument({data:new Uint8Array(bytes),isEvalSupported:false,verbosity:0});return (await task.promise).numPages;}
 catch(e){
  if(e?.name==='PasswordException')throw new HttpError(422,'This PDF is password-protected. Remove the password and upload it again.');
  throw new HttpError(415,'This file could not be read as a PDF. Upload a different PDF.');
 }finally{await task?.destroy();}
}
