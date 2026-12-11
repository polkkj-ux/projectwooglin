// PIP prototype: monthly trader review one-pager (the PIP counterpart of lib/callprep.js).
// Assembled ONLY from what lib/pip/limits.js and lib/pip/obligations.js already return, plus the reported
// daily rows for the trend. No new limit calculation; no LLM. Questions come from a fixed mapping.
import {minor} from '../finance.js';
import {fmtUSD} from './limits.js';

export const MAX_REVIEW_QUESTIONS=6;
const lc1=t=>t.charAt(0).toLowerCase()+t.slice(1); // "Monthly P&L…" → "monthly P&L…"; keeps acronyms
const usd=s=>fmtUSD(minor(String(s),{signed:true}));

// trader: one evaluateTrader() result; obligations: evaluateObligations() for this trader; dailyRows: all daily rows.
export function traderReview(trader,obligations,dailyRows){
 const L=Object.fromEntries(trader.limits.map(l=>[l.key,l]));
 const trend=dailyRows.filter(r=>r.trader_id===trader.trader_id&&r.date<=trader.as_of).sort((a,b)=>a.date<b.date?-1:1)
  .map(r=>({date:r.date,equity_usd:r.equity_usd||null,daily_pnl_usd:r.daily_pnl_usd||null,equity_text:r.equity_usd?usd(r.equity_usd):'not reported',pnl_text:r.daily_pnl_usd?usd(r.daily_pnl_usd):'not reported'}));
 const c=L.collateral_use;
 const collateral=c.status==='cannot_calculate'?{status:c.status,text:c.headroom_text}:{status:c.status,use:c.value_text,limit:c.limit_text,text:c.headroom_text,detail:c.detail};

 // Questions: fixed rules, most serious first (rule number = rank), at most six.
 const q=[];const ask=(rule,text)=>q.push({rule,text});
 if(c.status==='breach')ask(1,`Collateral use is ${c.value_text} against the ${c.limit_text.replace(' max','')} maximum. Can you post the ${usd(c.shortfall_usd)} needed, or which positions will you reduce, and by when?`);
 const d=L.daily_loss;
 if(d.status==='breach')ask(2,d.reduced_risk?`Reduced-risk mode is on and today's ${d.value_text} is ${usd(d.shortfall_usd)} over the halved ${d.limit_text.replace(' (halved)','')} limit. What happened today, and what changes in the book tomorrow?`:`Today's ${d.value_text} is ${usd(d.shortfall_usd)} over the ${d.limit_text} daily loss limit. What happened, and what changes tomorrow?`);
 const w=L.drawdown;
 if(w.status==='breach')ask(3,`Drawdown is ${w.value_text}, past the ${w.limit_text.replace(' max','')} maximum. What is the plan to bring risk down?`);
 const m=L.concentration;
 if(m.status==='breach')ask(4,`${m.value_text.replace(' in ',' of gross MWh is in ')} against a ${m.limit_text.replace(' max','')} maximum. Can you ${m.headroom_text.replace(/^cut/,'cut')} this week, or is there a reason to hold it?`);
 if(trader.limits.some(l=>l.status==='cannot_calculate'))ask(5,`We have no daily report since ${trader.last_report||'the start'}, so the limits cannot be checked. When will the missing reports arrive, and is anything wrong with the book?`);
 for(const o of obligations.obligations){
  if(o.status==='missing')ask(6,`The ${lc1(o.obligation)} (${o.authority}, ${o.period}) is ${o.days_overdue} day${o.days_overdue===1?'':'s'} overdue. When will it be filed?`);
  else if(o.status==='late')ask(7,`The ${o.obligation} (${o.authority}, ${o.period}) was filed ${o.days_late} day${o.days_late===1?'':'s'} late. What changes so the next one is on time?`);
  else if(o.status==='due_soon')ask(8,`The ${lc1(o.obligation)} (${o.authority}) is due ${o.due_date}. Is it on track?`);
 }
 const near=trader.limits.filter(l=>l.status==='near');
 for(const l of near)ask(9,`${l.label} is ${l.value_text} against a ${l.limit_text.replace(' max',' maximum')}: ${l.headroom_text}. What would you cut first if it moves further?`);
 if(d.reduced_risk&&d.status!=='breach')ask(10,`Reduced-risk mode is on (daily loss limit halved to ${d.limit_text.replace(' (halved)','')}). What is your plan to rebuild equity past the ${d.reduced_risk_trigger} trigger?`);
 if(!q.length)ask(11,'All limits pass with room and filings are current. Are you planning new markets, nodes or larger positions we should know about?');
 q.sort((a,b)=>a.rule-b.rule);
 const shown=q.slice(0,MAX_REVIEW_QUESTIONS);

 return {synthetic:true,as_of:trader.as_of,title:`Monthly trader review – ${trader.trader_id} ${trader.entity_name}`,
  trader:{trader_id:trader.trader_id,entity_name:trader.entity_name,desk:trader.desk,markets:trader.markets,capital_committed_usd:trader.capital_committed_usd,capital_committed_text:usd(trader.capital_committed_usd),last_report:trader.last_report},
  status:trader.status,reason:trader.reason,
  scorecard:trader.limits.map(l=>({key:l.key,label:l.label,status:l.status,value_text:l.value_text,limit_text:l.limit_text,headroom_text:l.headroom_text})),
  trend,collateral,obligations:obligations.obligations.map(o=>({obligation_id:o.obligation_id,authority:o.authority,obligation:o.obligation,period:o.period,due_date:o.due_date,status:o.status,label:o.label,detail:o.detail})),
  questions:shown,questions_omitted:q.length-shown.length,
  rules:{question_order:'Fixed mapping in lib/pip/review.js, most serious first, at most six.'},
  footer:'Synthetic data. Limits and deadlines are illustrative. Results are for review, not a finding of default.'};
}
