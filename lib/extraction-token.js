// A sealed copy of a finished LlamaExtract job, handed to the browser so the job can be deleted from LlamaCloud
// as soon as it is read. The browser sends the copy back when the analyst confirms values; the server checks
// the HMAC, so the copy cannot be edited: the browser still never supplies a number. The HMAC key is derived
// from LLAMA_CLOUD_API_KEY, so no extra secret is needed, and a copy only works on a server with that key.
import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {deflateRawSync,inflateRawSync} from 'node:zlib';
import {HttpError} from './limits.js';

const VERSION='v1';
export const TOKEN_TTL_MS=24*3600_000;   // a review copy works for a day
const MAX_JSON=4_000_000;                 // inflated size cap
const secret=key=>createHash('sha256').update('covwatch extraction copy v1\0'+key).digest();
const mac=(key,body)=>createHmac('sha256',secret(key)).update(VERSION+'.'+body).digest('base64url');
// Only what the review needs: the values and their citation metadata.
const slim=job=>({id:job.id,status:job.status,extract_result:job.extract_result,extract_metadata:job.extract_metadata});

export function seal(job,{key=process.env.LLAMA_CLOUD_API_KEY,now=Date.now()}={}){
 if(!key)throw Error('LLAMA_CLOUD_API_KEY is not set');
 const body=deflateRawSync(Buffer.from(JSON.stringify({at:now,job:slim(job)}))).toString('base64url');
 return `${VERSION}.${body}.${mac(key,body)}`;
}
export function unseal(token,{key=process.env.LLAMA_CLOUD_API_KEY,now=Date.now(),ttl=TOKEN_TTL_MS}={}){
 const bad=()=>new HttpError(400,'This review copy is not valid. Upload the PDF again.');
 if(!key)throw Error('LLAMA_CLOUD_API_KEY is not set');
 if(typeof token!=='string'||token.length>3_000_000)throw bad();
 const [v,body,sig]=token.split('.');
 if(v!==VERSION||!body||!sig||!/^[A-Za-z0-9_-]+$/.test(body+sig))throw bad();
 const want=Buffer.from(mac(key,body)),got=Buffer.from(sig);
 if(want.length!==got.length||!timingSafeEqual(want,got))throw bad();
 let o;try{o=JSON.parse(inflateRawSync(Buffer.from(body,'base64url'),{maxOutputLength:MAX_JSON}).toString('utf8'));}catch{throw bad();}
 if(!Number.isFinite(o?.at)||now-o.at>ttl)throw new HttpError(410,'This review copy has expired (after 24 hours). Upload the PDF again.');
 return o.job;
}
