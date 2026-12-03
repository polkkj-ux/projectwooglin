// Filename, size and type check for an uploaded document (statement PDFs, policy PDF or TXT).
export function validateDocument(bytes,filename){
 if(!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>5242880)throw Error('Document must be 1 byte to 5 MB');
 if(!/^[A-Za-z0-9_. -]{1,100}$/.test(filename)||filename.includes('..'))throw Error('Use a simple filename');
 const ext=filename.split('.').pop().toLowerCase();if(!['pdf','txt','csv'].includes(ext))throw Error('Use PDF, TXT or CSV');
 if(ext==='pdf'&&bytes.subarray(0,5).toString()!=='%PDF-')throw Error('Invalid PDF header');
 return ext==='pdf'?'application/pdf':ext==='csv'?'text/csv':'text/plain';
}
