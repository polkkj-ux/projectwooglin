import {createHash} from 'node:crypto';
export const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
export function verifyCitation(text,{start,end,quote}){return Number.isInteger(start)&&Number.isInteger(end)&&start>=0&&end>start&&end<=text.length&&text.slice(start,end)===quote;}
