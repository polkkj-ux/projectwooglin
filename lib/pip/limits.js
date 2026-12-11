// PIP prototype: trader risk-limit engine. Pure functions, no I/O; money in exact BigInt cents (lib/finance.js),
// percentages in exact hundredths of a percent. Missing or invalid input gives cannot_calculate, never pass.
// Prototype scope: agreement citations are not built yet (limits come from data/pip/limits.csv only).
import {minor,amount} from '../finance.js';
import {parseDate} from '../reporting.js';

export const PIP_SETTINGS=Object.freeze({
 near_points_hundredths:300,   // "near": passing with under 3.00 percentage points of headroom
 near_daily_loss_share_pct:25, // daily loss: passing with under 25% of the limit left
});
export const STATUS_RANK={breach:0,cannot_calculate:1,near:2,pass:3};
export const LIMIT_LABELS={drawdown:'Drawdown',daily_loss:'Daily loss',collateral_use:'Collateral use',concentration:'Market concentration'};

const money=v=>{try{return v===undefined||v===null||String(v).trim()===''?null:minor(String(v).trim(),{signed:true});}catch{return null;}};
const pct=v=>{try{return v===undefined||v===null||String(v).trim()===''?null:minor(String(v).trim());}catch{return null;}}; // hundredths of a percent
const intOrNull=v=>/^\d+$/.test(String(v??'').trim())?BigInt(String(v).trim()):null;
const cdiv=(a,b)=>(a+b-1n)/b; // ceiling for non-negative BigInt
// num/den as a percentage in hundredths, rounded half up (display only; statuses use exact cross-multiplication).
const pctOf=(num,den)=>(num*10000n*2n/den+1n)/2n;
export const fmtUSD=c=>{const s=amount(c<0n?-c:c);const [w,f]=s.split('.');return (c<0n?'-':'')+'$'+w.replace(/\B(?=(\d{3})+(?!\d))/g,',')+'.'+f;};
export const fmtPct=h=>amount(h)+'%';
const fmtMWh=n=>n.toString().replace(/\B(?=(\d{3})+(?!\d))/g,',')+' MWh';

function cannot(key,limitText,why){return {key,label:LIMIT_LABELS[key],status:'cannot_calculate',value:null,limit:null,value_text:'Cannot calculate',limit_text:limitText,headroom_usd:null,shortfall_usd:null,headroom_text:why,detail:why};}

// One trader's four limits on the as-of date.
export function evaluateTrader(trader,limits,dailyRows,exposureRows,{asOf,tradingDays=[]}={}){
 if(!parseDate(asOf))throw Error('asOf must be YYYY-MM-DD');
 const S=PIP_SETTINGS,L=limits||{};
 const maxDD=pct(L.max_drawdown_pct),dll=money(L.daily_loss_limit_usd),maxCU=pct(L.max_collateral_use_pct),maxMC=pct(L.max_market_concentration_pct),trig=pct(L.reduced_risk_trigger_pct);
 const rows=dailyRows.filter(r=>r.trader_id===trader.trader_id&&parseDate(r.date)&&r.date<=asOf).sort((a,b)=>a.date<b.date?-1:1);
 const today=rows.find(r=>r.date===asOf)||null;
 const prior=rows.filter(r=>r.date<asOf).pop()||null;
 const lastDate=rows.length?rows[rows.length-1].date:null;
 const missedDays=tradingDays.filter(d=>d<=asOf&&(!lastDate||d>lastDate)).length;
 const noReport=!today?(lastDate?`No daily report for ${missedDays} trading day${missedDays===1?'':'s'} (last report ${lastDate}).`:'No daily reports.'):null;
 const out={};

 // Drawdown: peak equity to date (reported window) to today's equity.
 let dd,ddHund,peak;dd=ddHund=peak=null; // assigned, not initialised: Vercel's file tracer statically evaluates initialisers and would compute null*10000n
 {const eqs=rows.map(r=>money(r.equity_usd));const eq=today?money(today.equity_usd):null;
  const limitText=maxDD===null?'not set':fmtPct(maxDD)+' max';
  if(!today)out.drawdown=cannot('drawdown',limitText,noReport);
  else if(eq===null||eqs.some(e=>e===null)||maxDD===null)out.drawdown=cannot('drawdown',limitText,'Equity or the drawdown limit is missing or invalid.');
  else{peak=eqs.reduce((m,e)=>e>m?e:m,eqs[0]);if(peak<=0n)out.drawdown=cannot('drawdown',limitText,'Peak equity is not positive.');
   else{dd=peak-eq;ddHund=pctOf(dd,peak);
    const floor=cdiv(peak*(10000n-maxDD),10000n); // lowest equity that still passes (at the limit passes)
    const room=eq-floor,breach=dd*10000n>maxDD*peak,near=!breach&&(maxDD*peak-dd*10000n)<BigInt(S.near_points_hundredths)*peak;
    out.drawdown={key:'drawdown',label:LIMIT_LABELS.drawdown,status:breach?'breach':near?'near':'pass',value:Number(ddHund)/100,limit:Number(maxDD)/100,
     value_text:fmtPct(ddHund),limit_text:fmtPct(maxDD)+' max',headroom_usd:breach?null:amount(room),shortfall_usd:breach?amount(-room):null,
     headroom_text:breach?`${fmtUSD(-room)} below the equity floor`:`${fmtUSD(room)} more loss before the limit`,
     detail:`Peak equity ${fmtUSD(peak)}, equity ${fmtUSD(eq)}.`};}}}

 // Daily loss: today's P&L against the limit, halved in reduced-risk mode (drawdown at or past the trigger).
 {const pnl=today?money(today.daily_pnl_usd):null;
  const reduced=ddHund!==null&&trig!==null&&dd*10000n>=trig*peak;
  const eff=dll===null?null:reduced?dll/2n:dll;
  const limitText=eff===null?'not set':fmtUSD(eff)+(reduced?' (halved)':'');
  if(!today)out.daily_loss=cannot('daily_loss',limitText,noReport);
  else if(pnl===null||dll===null||(trig!==null&&ddHund===null))out.daily_loss=cannot('daily_loss',limitText,'Daily P&L, the limit or the drawdown needed for reduced-risk mode is missing.');
  else{const loss=pnl<0n?-pnl:0n,room=eff-loss,breach=loss>eff,near=!breach&&room*100n<eff*BigInt(S.near_daily_loss_share_pct);
   out.daily_loss={key:'daily_loss',label:LIMIT_LABELS.daily_loss,status:breach?'breach':near?'near':'pass',value:Number(loss)/100,limit:Number(eff)/100,
    value_text:pnl<0n?fmtUSD(loss)+' loss':fmtUSD(pnl)+' gain',limit_text:limitText,headroom_usd:breach?null:amount(room),shortfall_usd:breach?amount(-room):null,
    headroom_text:breach?`${fmtUSD(-room)} over the limit`:`${fmtUSD(room)} under the limit`,
    reduced_risk:reduced,limit_usd:amount(eff),normal_limit_usd:amount(dll),reduced_risk_trigger:trig===null?null:fmtPct(trig),
    detail:reduced?`Reduced-risk mode is on: drawdown ${fmtPct(ddHund)} is at or past the ${fmtPct(trig)} trigger, so the ${fmtUSD(dll)} limit is halved.`:`Normal limit; reduced-risk mode starts at ${trig===null?'(no trigger set)':fmtPct(trig)} drawdown.`};}}

 // Collateral use: ISO requirement / collateral posted.
 {const posted=today?money(today.collateral_posted_usd):null,req=today?money(today.collateral_required_usd):null;
  const limitText=maxCU===null?'not set':fmtPct(maxCU)+' max';
  if(!today)out.collateral_use=cannot('collateral_use',limitText,noReport);
  else if(posted===null||req===null||maxCU===null||posted<=0n||req<0n)out.collateral_use=cannot('collateral_use',limitText,'Collateral posted or required is missing or invalid.');
  else{const breach=req*10000n>maxCU*posted,near=!breach&&(maxCU*posted-req*10000n)<BigInt(S.near_points_hundredths)*posted;
   const need=cdiv(req*10000n,maxCU)-posted; // extra collateral to return to the limit
   const room=maxCU*posted/10000n-req;       // further requirement the posted collateral absorbs
   const preq=prior?money(prior.collateral_required_usd):null;
   out.collateral_use={key:'collateral_use',label:LIMIT_LABELS.collateral_use,status:breach?'breach':near?'near':'pass',value:Number(pctOf(req,posted))/100,limit:Number(maxCU)/100,
    value_text:fmtPct(pctOf(req,posted)),limit_text:limitText,headroom_usd:breach?null:amount(room),shortfall_usd:breach?amount(need):null,
    headroom_text:breach?`post ${fmtUSD(need)} more collateral`:`${fmtUSD(room)} more requirement covered`,
    detail:`Required ${fmtUSD(req)} of ${fmtUSD(posted)} posted`+(preq!==null&&preq!==req?`; requirement ${preq<req?'rose':'fell'} from ${fmtUSD(preq)} on ${prior.date}.`:'.')};}}

 // Market concentration: largest market's gross MWh / total gross MWh.
 {const ex=exposureRows.filter(r=>r.trader_id===trader.trader_id&&r.date===asOf);
  const mwh=ex.map(r=>intOrNull(r.gross_mwh));
  const limitText=maxMC===null?'not set':fmtPct(maxMC)+' max';
  if(!ex.length)out.concentration=cannot('concentration',limitText,noReport||`No exposure report for ${asOf}.`);
  else if(mwh.some(v=>v===null)||maxMC===null)out.concentration=cannot('concentration',limitText,'Exposure or the concentration limit is missing or invalid.');
  else{const total=mwh.reduce((a,b)=>a+b,0n);let top=0;mwh.forEach((v,i)=>{if(v>mwh[top])top=i;});const big=mwh[top],mkt=ex[top].market;
   if(total<=0n)out.concentration=cannot('concentration',limitText,'Total exposure is zero.');
   else{const breach=big*10000n>maxMC*total,near=!breach&&(maxMC*total-big*10000n)<BigInt(S.near_points_hundredths)*total;
    const cut=breach?cdiv(big*10000n-maxMC*total,10000n-maxMC):0n;
    out.concentration={key:'concentration',label:LIMIT_LABELS.concentration,status:breach?'breach':near?'near':'pass',value:Number(pctOf(big,total))/100,limit:Number(maxMC)/100,
     value_text:`${fmtPct(pctOf(big,total))} in ${mkt}`,limit_text:limitText,headroom_usd:null,shortfall_usd:null,market:mkt,shortfall_mwh:breach?Number(cut):null,
     headroom_text:breach?`cut ${fmtMWh(cut)} in ${mkt}`:`${amount(maxMC-pctOf(big,total))} points below the limit`,
     detail:`${fmtMWh(big)} of ${fmtMWh(total)} gross in ${mkt}.`};}}}

 const list=['drawdown','daily_loss','collateral_use','concentration'].map(k=>out[k]);
 const status=list.reduce((w,c)=>STATUS_RANK[c.status]<STATUS_RANK[w]?c.status:w,'pass');
 const shortfall=list.filter(c=>c.status==='breach'&&c.shortfall_usd).reduce((s,c)=>s+minor(c.shortfall_usd),0n);
 return {trader_id:trader.trader_id,entity_name:trader.entity_name,desk:trader.desk,markets:String(trader.markets||'').split('|').filter(Boolean),
  capital_committed_usd:trader.capital_committed_usd,as_of:asOf,last_report:lastDate,status,shortfall_usd:amount(shortfall),reason:reason(status,out,noReport),limits:list};
}

function reason(status,o,noReport){
 if(status==='cannot_calculate'&&noReport)return `${noReport.replace(/\.$/,'')}, so drawdown, daily loss, collateral use and concentration cannot be calculated; none is shown as passing.`;
 const parts=[];
 const d=o.daily_loss,c=o.collateral_use,m=o.concentration,w=o.drawdown;
 if(c.status==='breach')parts.push(`Collateral use is ${c.value_text} against the ${c.limit_text.replace(' max','')} maximum (${c.detail.replace(/\.$/,'').replace(/^Required/,'required')}): post ${fmtUSD(minor(c.shortfall_usd))} more collateral to return to the limit.`);
 if(d.status==='breach')parts.push(d.reduced_risk?`Drawdown of ${w.value_text} passed the ${d.reduced_risk_trigger} trigger, so reduced-risk mode halves the daily loss limit to ${fmtUSD(minor(d.limit_usd))}; today's ${d.value_text} breaches it by ${fmtUSD(minor(d.shortfall_usd))}, though it would have passed the normal ${fmtUSD(minor(d.normal_limit_usd))} limit.`:`Today's ${d.value_text} breaches the ${d.limit_text} daily loss limit by ${fmtUSD(minor(d.shortfall_usd))}.`);
 if(w.status==='breach')parts.push(`Drawdown is ${w.value_text} against the ${w.limit_text.replace(' max','')} maximum: ${w.headroom_text}.`);
 if(m.status==='breach')parts.push(`${m.value_text.replace(' in ',' of gross MWh is in ')} against a ${m.limit_text.replace(' max','')} maximum: ${m.headroom_text} to return to the limit.`);
 if(parts.length)return parts.join(' ');
 const cc=[w,d,c,m].filter(x=>x.status==='cannot_calculate');
 if(cc.length)return `${cc.map(x=>x.label).join(', ')} cannot be calculated: ${cc[0].detail}`;
 const nr=[w,d,c,m].filter(x=>x.status==='near');
 if(nr.length)return nr.map(x=>`${x.label} is ${x.value_text} against a ${x.limit_text.replace(' max','')} maximum: ${x.headroom_text}.`).join(' ');
 return `All four limits pass with room: drawdown ${w.value_text}, collateral use ${c.value_text}, largest market ${m.value_text}.`;
}

// All traders, worst first: breaches (largest dollar shortfall first), cannot calculate, near a limit, healthy.
export function evaluatePortfolio(traders,limitRows,dailyRows,exposureRows,{asOf}){
 const tradingDays=[...new Set(dailyRows.map(r=>r.date).filter(d=>parseDate(d)))].sort();
 const res=traders.map(t=>evaluateTrader(t,limitRows.find(l=>l.trader_id===t.trader_id),dailyRows,exposureRows,{asOf,tradingDays}));
 res.sort((a,b)=>STATUS_RANK[a.status]-STATUS_RANK[b.status]||(minor(b.shortfall_usd)>minor(a.shortfall_usd)?1:minor(b.shortfall_usd)<minor(a.shortfall_usd)?-1:0)||(a.trader_id<b.trader_id?-1:1));
 const counts={breach:0,cannot_calculate:0,near:0,pass:0};for(const r of res)counts[r.status]++;
 return {as_of:asOf,settings:PIP_SETTINGS,counts,traders:res};
}
