// PIP prototype smoke test: the portfolio API returns the six synthetic traders in the DATA.md priority order.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from '../server.js';

test('GET /api/pip/portfolio returns six traders worst first, as handoff/pip/DATA.md expects',async()=>{
 const s=createServer();await new Promise(r=>s.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+s.address().port;
 try{
  const r=await fetch(base+'/api/pip/portfolio');assert.equal(r.status,200);const p=await r.json();
  assert.equal(p.as_of,'2026-12-10');assert.equal(p.synthetic,true);
  assert.deepEqual(p.traders.map(t=>t.trader_id),['T-04','T-03','T-06','T-05','T-02','T-01']);
  assert.deepEqual(p.traders.map(t=>t.status),['breach','breach','breach','cannot_calculate','near','pass']);
  for(const t of p.traders)assert.ok(t.reason.length>20,`${t.trader_id} has a reason sentence`);
  const page=await fetch(base+'/pip');assert.equal(page.status,200);assert.match(await page.text(),/Trader oversight/);
 }finally{s.close();}
});

test('GET /api/pip/review builds the monthly review: at most six questions, most serious first',async()=>{
 const s=createServer();await new Promise(r=>s.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+s.address().port;
 try{
  const r=await fetch(base+'/api/pip/review?id=T-04');assert.equal(r.status,200);const v=await r.json();
  assert.equal(v.trader.trader_id,'T-04');assert.equal(v.scorecard.length,4);assert.equal(v.trend.length,10);
  assert.ok(v.questions.length>=1&&v.questions.length<=6);
  assert.match(v.questions[0].text,/\$282,352\.95/);
  for(let i=1;i<v.questions.length;i++)assert.ok(v.questions[i].rule>=v.questions[i-1].rule);
  const t5=await (await fetch(base+'/api/pip/review?id=T-05')).json();assert.match(t5.questions[0].text,/cannot be checked/);
  assert.equal((await fetch(base+'/api/pip/review?id=NOPE')).status,404);
 }finally{s.close();}
});
