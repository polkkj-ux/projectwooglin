// The wrong-line citation (post1 Task 5, decision B): values cited at the same page position as a different
// line item get a warning on the review screen. Confirmation is not blocked and no value changes.
import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';
import {normalizeExtraction,reviewItems} from '../lib/statements.js';
import {createServer} from '../server.js';

const saved=async n=>JSON.parse(await fs.readFile(new URL(`../data/statements/${n}.extracted.json`,import.meta.url),'utf8'));
const flagged=items=>items.filter(i=>i.same_spot.length).map(i=>`${i.id}~${i.same_spot.map(o=>o.id).join(',')}`).sort();

test('BOR-01: the cash-taxes citations on the income-tax-expense line are flagged both ways; BOR-09 has none',async()=>{
 const items=reviewItems(normalizeExtraction(await saved('BOR-01_2026-Q3')));
 const f=flagged(items);
 for(const q of ['2025-Q4','2026-Q3']){assert.ok(f.includes(`${q}:cash_taxes~${q}:income_tax_expense`),q);assert.ok(f.includes(`${q}:income_tax_expense~${q}:cash_taxes`),q);}
 assert.ok(f.includes('2026-Q1:total_assets~2026-Q1:total_liabilities_and_equity'),'the same mistake on the balance sheet');
 assert.equal(f.length,6);
 const plain=reviewItems(normalizeExtraction(await saved('BOR-01_2026-Q3')));
 assert.equal(items.find(i=>i.id==='2026-Q3:cash_taxes').confirmable,true,'a warning, not a block');
 assert.deepEqual(items.map(i=>[i.id,i.value,i.confirmable]),plain.map(i=>[i.id,i.value,i.confirmable]));
 assert.deepEqual(flagged(reviewItems(normalizeExtraction(await saved('BOR-09_2026-Q3')))),[]);
});

test('the saved BOR-01 review served to the live site carries the warning, and the page renders it',async()=>{
 const s=createServer();await new Promise(r=>s.listen(0,'127.0.0.1',r));
 try{const j=await (await fetch(`http://127.0.0.1:${s.address().port}/api/statements/saved?name=BOR-01_2026-Q3`)).json();
  const it=j.items.find(i=>i.id==='2026-Q3:cash_taxes');assert.deepEqual(it.same_spot.map(o=>o.key),['income_tax_expense']);
 }finally{s.close();}
 const page=await fs.readFile(new URL('../public/statements.html',import.meta.url),'utf8');
 assert.match(page,/Cited at the same spot as \$\{it\.same_spot\.map/);assert.equal(page.match(/spotWarn\(it\)/g).length,2,'quoted and location-only citations both show it');
});
