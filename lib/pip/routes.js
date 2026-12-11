// PIP prototype routes (server.js delegates /api/pip/* here). Read-only, synthetic data in data/pip/.
import fs from 'node:fs/promises';
import {parseCSV} from '../csv.js';
import {evaluatePortfolio} from './limits.js';
import {evaluateObligations} from './obligations.js';
import {traderReview} from './review.js';

export const PIP_AS_OF='2026-12-10'; // fixed data date, never "today"
export const PIP_NOTE='Prototype on synthetic data. Traders, limits and deadlines are illustrative, not checked against current ISO or FERC rules, and not Power Innovation Partners\' actual process. Results are for review, not a finding of default.';
const ROOT=new URL('../../data/pip/',import.meta.url);
const csv=async n=>parseCSV(await fs.readFile(new URL(n,ROOT),'utf8'));

export async function pipData(){
 const [traders,limits,daily,exposure,obligations]=await Promise.all(['traders.csv','limits.csv','daily.csv','exposure.csv','obligations.csv'].map(csv));
 return {traders,limits,daily,exposure,obligations};
}
export async function pipPortfolio(){
 const d=await pipData();
 const p=evaluatePortfolio(d.traders,d.limits,d.daily,d.exposure,{asOf:PIP_AS_OF});
 const o=evaluateObligations(d.obligations,{asOf:PIP_AS_OF});
 return {synthetic:true,note:PIP_NOTE,...p,obligation_counts:o.counts,obligations_late_or_missing:o.counts.late+o.counts.missing};
}

export async function handlePip(req,res,{url,send}){
 const p=url.pathname;
 if(req.method!=='GET')return send(405,{error:'GET only'});
 if(p==='/api/pip/portfolio')return send(200,await pipPortfolio());
 if(p==='/api/pip/trader'){
  const id=url.searchParams.get('id');const pf=await pipPortfolio();const t=pf.traders.find(x=>x.trader_id===id);
  if(!t)return send(404,{error:'Unknown trader id'});
  const d=await pipData();const o=evaluateObligations(d.obligations.filter(r=>r.trader_id===id),{asOf:PIP_AS_OF});
  return send(200,{synthetic:true,note:PIP_NOTE,as_of:PIP_AS_OF,trader:t,obligations:o});
 }
 // Monthly trader review one-pager (like /api/callprep): assembled from the limit and obligation results only.
 if(p==='/api/pip/review'){
  const id=url.searchParams.get('id');const pf=await pipPortfolio();const t=pf.traders.find(x=>x.trader_id===id);
  if(!t)return send(404,{error:'Unknown trader id'});
  const d=await pipData();return send(200,{note:PIP_NOTE,...traderReview(t,evaluateObligations(d.obligations.filter(r=>r.trader_id===id),{asOf:PIP_AS_OF}),d.daily)});
 }
 if(p==='/api/pip/obligations'){const d=await pipData();return send(200,{synthetic:true,note:PIP_NOTE,...evaluateObligations(d.obligations,{asOf:PIP_AS_OF}),traders:d.traders.map(t=>({trader_id:t.trader_id,entity_name:t.entity_name}))});}
 return send(404,{error:'Route not found'});
}
