import {requestJSON} from './sources.js';
export function validateDocument(bytes,filename){
 if(!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>5242880)throw Error('Document must be 1 byte to 5 MB');
 if(!/^[A-Za-z0-9_. -]{1,100}$/.test(filename)||filename.includes('..'))throw Error('Use a simple filename');
 const ext=filename.split('.').pop().toLowerCase();if(!['pdf','txt','csv'].includes(ext))throw Error('Use PDF, TXT or CSV');
 if(ext==='pdf'&&bytes.subarray(0,5).toString()!=='%PDF-')throw Error('Invalid PDF header');
 return ext==='pdf'?'application/pdf':ext==='csv'?'text/csv':'text/plain';
}
export async function startParse(bytes,filename,{key=process.env.LLAMA_CLOUD_API_KEY,fetcher=fetch}={}){
 const media=validateDocument(bytes,filename);if(!key)throw Error('LLAMA_CLOUD_API_KEY required');
 const form=new FormData();form.append('file',new Blob([bytes],{type:media}),filename);form.append('configuration',JSON.stringify({tier:'fast',version:'2026-06-15'}));
 return requestJSON('https://api.cloud.llamaindex.ai/api/v2/parse/upload',{method:'POST',headers:{Authorization:`Bearer ${key}`},body:form},fetcher);
}
export function getParse(jobId,{key=process.env.LLAMA_CLOUD_API_KEY,fetcher=fetch}={}){
 if(!/^[a-zA-Z0-9-]+$/.test(jobId)||!key)throw Error('Valid job ID and LlamaParse key required');
 return requestJSON(`https://api.cloud.llamaindex.ai/api/v2/parse/${jobId}?expand=markdown`,{headers:{Authorization:`Bearer ${key}`}},fetcher);
}

// Pull markdown text out of a LlamaParse v2 result. Response shapes are not verified against a live
// account (only mocked), so accept the plausible variants and return null rather than guess.
export function extractParseText(result){
 const pages=result?.markdown?.pages;
 if(Array.isArray(pages)){const t=pages.map(x=>typeof x?.markdown==='string'?x.markdown:'').filter(Boolean).join('\n\n');if(t)return t;}
 if(typeof result?.markdown_full==='string'&&result.markdown_full)return result.markdown_full;
 if(typeof result?.markdown==='string'&&result.markdown)return result.markdown;
 return null;
}
