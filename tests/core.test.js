import {test} from 'node:test';import assert from 'node:assert/strict';
import {minor,amount} from '../lib/finance.js';
import {parseCSV,toCSV} from '../lib/csv.js';
import {createServer} from '../server.js';
test('money precision, rounding, negative values and invalid inputs',()=>{assert.equal(minor('90071992547409.93'),9007199254740993n);assert.equal(amount(-129n),'-1.29');for(const v of ['1.001','NaN','1e3','-1',''])assert.throws(()=>minor(v));assert.equal(minor('-0.29',{signed:true}),-29n);});
test('CSV quoting, newlines, BOM, invalid shape and round trip',()=>{const a=[{id:'001',name:'Acme, "Ltd"',notes:'one\ntwo'}];assert.deepEqual(parseCSV(toCSV(a)),a);assert.equal(parseCSV('\uFEFFa,b\r\n1,2\r\n')[0].a,'1');for(const v of ['a,a\n1,2','a,b\n1','a\n"unfinished','a\n"x"bad'])assert.throws(()=>parseCSV(v));});
// Starter-pack routes were removed (post1 Task 3). They and any other unknown /api/* path must be a plain JSON 404, with or without a bearer token.
test('API health, removed starter routes and unknown paths are a plain 404, origin check and invalid input',async()=>{const server=createServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${server.address().port}`;try{
 const health=await fetch(base+'/api/health');assert.equal(health.status,200);const hj=await health.json();assert.equal(hj.ok,true);assert.equal('supabaseConfigured' in hj,false);
 const gone=[['GET','/api/policy/parse/job-1'],['GET','/api/sample'],['POST','/api/analyze'],['POST','/api/runway'],['GET','/api/teams'],['POST','/api/teams'],['POST','/api/members'],['POST','/api/datasets/import'],['POST','/api/documents'],['POST','/api/documents/00000000-0000-0000-0000-000000000000/parse'],['GET','/api/documents/00000000-0000-0000-0000-000000000000/result'],['POST','/api/documents/text'],['POST','/api/evidence/search'],['POST','/api/findings'],['GET','/api/no-such-route']];
 for(const [method,p] of gone)for(const headers of [{},{Authorization:'Bearer fake-token'}]){const r=await fetch(base+p,{method,headers,body:method==='POST'?'{}':undefined});assert.equal(r.status,404,method+' '+p);assert.match(r.headers.get('content-type'),/application\/json/);assert.deepEqual(await r.json(),{error:'Route not found'});}
 assert.equal((await fetch(base+'/api/health',{headers:{Origin:'https://example.com'}})).status,403);
 const bad=await fetch(base+'/api/covenants',{method:'POST',body:'{not json'});assert.equal(bad.status,400);const bj=await bad.json();assert.deepEqual(Object.keys(bj),['error']);assert.doesNotMatch(bj.error,/\n\s+at /);
 assert.equal((await fetch(base+'/api/covenants',{method:'POST',body:JSON.stringify({csv:'bad\n1'})})).status,400);
}finally{await new Promise(r=>server.close(r));}});
