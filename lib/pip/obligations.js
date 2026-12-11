// PIP prototype: compliance calendar. Pure functions; calendar arithmetic is imported from lib/reporting.js.
// An invalid date is reported as invalid, never as done.
import {parseDate,daysBetween} from '../reporting.js';

export const OBLIGATION_STATUSES=['missing','late','invalid','due_soon','not_yet_due','done']; // worst first
export const OBLIGATION_LABELS={missing:'Missing',late:'Late',invalid:'Invalid date',due_soon:'Due soon',not_yet_due:'Not yet due',done:'Done'};
export const DUE_SOON_DAYS=14;
const rank=s=>OBLIGATION_STATUSES.indexOf(s);

export function obligationStatus(row,asOf){
 const due=String(row.due_date??'').trim(),done=String(row.completed_date??'').trim();
 if(!parseDate(due))return {status:'invalid',detail:`Due date "${due}" is not a valid YYYY-MM-DD date.`};
 if(done&&!parseDate(done))return {status:'invalid',detail:`Completed date "${done}" is not a valid YYYY-MM-DD date.`};
 if(done&&done>asOf)return {status:'invalid',detail:`Completed date ${done} is after the as-of date ${asOf}.`};
 if(done){const late=daysBetween(due,done);return late>0?{status:'late',days_late:late,detail:`Completed ${done}, ${late} day${late===1?'':'s'} after the ${due} due date.`}:{status:'done',detail:`Completed ${done}.`};}
 const left=daysBetween(asOf,due);
 if(left<0)return {status:'missing',days_overdue:-left,detail:`Not completed; ${-left} day${left===-1?'':'s'} overdue (due ${due}).`};
 if(left<=DUE_SOON_DAYS)return {status:'due_soon',days_until_due:left,detail:left===0?`Due today (${due}).`:`Due ${due}, in ${left} day${left===1?'':'s'}.`};
 return {status:'not_yet_due',days_until_due:left,detail:`Due ${due}, in ${left} days.`};
}

const summarize=(list,key)=>{const m={};for(const o of list){const s=m[o[key]]||(m[o[key]]={[key]:o[key],worst:'done',counts:Object.fromEntries(OBLIGATION_STATUSES.map(x=>[x,0]))});s.counts[o.status]++;if(rank(o.status)<rank(s.worst))s.worst=o.status;}
 return Object.values(m).sort((a,b)=>rank(a.worst)-rank(b.worst)||(a[key]<b[key]?-1:1));};

export function evaluateObligations(rows,{asOf}){
 if(!parseDate(asOf))throw Error('asOf must be YYYY-MM-DD');
 const list=rows.map(r=>{const s=obligationStatus(r,asOf);return {obligation_id:r.obligation_id,trader_id:r.trader_id,authority:r.authority,obligation:r.obligation,period:r.period,
  due_date:r.due_date,completed_date:r.completed_date||null,evidence:r.evidence||null,label:OBLIGATION_LABELS[s.status],...s};});
 list.sort((a,b)=>rank(a.status)-rank(b.status)||(b.days_overdue??b.days_late??0)-(a.days_overdue??a.days_late??0)||String(a.due_date).localeCompare(String(b.due_date))||(a.obligation_id<b.obligation_id?-1:1));
 const counts=Object.fromEntries(OBLIGATION_STATUSES.map(x=>[x,list.filter(o=>o.status===x).length]));
 return {as_of:asOf,due_soon_days:DUE_SOON_DAYS,counts,obligations:list,by_trader:summarize(list,'trader_id'),by_authority:summarize(list,'authority')};
}
