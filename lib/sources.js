export async function requestJSON(url,options={},fetcher=fetch){
 const response=await fetcher(url,{...options,signal:options.signal||AbortSignal.timeout(30000)});
 if(!response.ok)throw Error(`Upstream HTTP ${response.status}; retry later if rate limited`);
 return response.json();
}
