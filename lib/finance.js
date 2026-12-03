export function minor(value,{signed=false,scale=2}={}) {
 if(!Number.isInteger(scale)||scale<0||scale>6)throw Error('Unsupported precision');
 const text=String(value);if(!(signed?/^-?\d+(\.\d+)?$/:/^\d+(\.\d+)?$/).test(text))throw Error('Invalid money');
 const negative=text.startsWith('-');const [whole,frac='']=text.replace('-','').split('.');if(frac.length>scale)throw Error('Too many decimal places');
 const n=BigInt(whole)*10n**BigInt(scale)+BigInt(frac.padEnd(scale,'0')||'0');return negative?-n:n;
}
export function amount(n,scale=2){n=BigInt(n);const s=n<0n?'-':'';n=n<0n?-n:n;const digits=n.toString().padStart(scale+1,'0');return s+(scale?digits.slice(0,-scale)+'.'+digits.slice(-scale):digits);}
export function ratio(n,d){if(BigInt(d)===0n)return null;return Number(BigInt(n)*10000n/BigInt(d))/10000;}
export function covenantCheck(r){
 if(r.currency!=='USD')throw Error('USD covenant fixture required');
 const debt=minor(r.debt_usd),ebitda=minor(r.ttm_ebitda_usd,{signed:true}),service=minor(r.ttm_debt_service_usd),cash=minor(r.ttm_available_cashflow_usd,{signed:true});
 const maximum=minor(r.max_leverage),minimum=minor(r.min_dscr);
 return {record_id:r.record_id,leverage:ebitda>0n?ratio(debt,ebitda):null,leverageBreach:ebitda>0n?debt*100n>maximum*ebitda:null,dscr:service>0n?ratio(cash,service):null,dscrBreach:service>0n?cash*100n<minimum*service:null,note:'Null means ratio cannot be evaluated; check agreement definitions.'};
}
