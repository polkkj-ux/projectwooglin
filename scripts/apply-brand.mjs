// npm run brand: copy the product name from brand.json into the pages and package.json.
// Each page records the name it currently uses in <meta name="application-name">; every occurrence of
// that name in the page is replaced with brand.json's name. The former name (formerName) is never touched.
import fs from 'node:fs';
import {BRAND} from '../lib/brand.js';
const root=new URL('../',import.meta.url);
const esc=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
for(const f of ['public/index.html','public/app.html','public/statements.html']){
 const u=new URL(f,root),html=fs.readFileSync(u,'utf8');
 const cur=html.match(/<meta name="application-name" content="([^"]+)">/)?.[1];
 if(!cur){console.error(`${f}: no <meta name="application-name">; add one with the current name.`);process.exitCode=1;continue;}
 if(cur===BRAND.name){console.log(`${f}: already ${cur}`);continue;}
 const next=html.replace(new RegExp(`\\b${esc(cur)}\\b`,'g'),BRAND.name);
 fs.writeFileSync(u,next);console.log(`${f}: ${cur} -> ${BRAND.name}`);
}
for(const f of ['package.json','package-lock.json']){
 const u=new URL(f,root),txt=fs.readFileSync(u,'utf8'),j=JSON.parse(txt);
 if(j.name===BRAND.package)continue;
 const old=j.name;j.name=BRAND.package;if(j.packages?.['']?.name)j.packages[''].name=BRAND.package;
 // keep the file's layout: indentation and line endings (the Windows checkout uses CRLF)
 const eol=txt.includes('\r\n')?'\r\n':'\n',indent=/^\{\r?\n/.test(txt)?2:0;
 fs.writeFileSync(u,(JSON.stringify(j,null,indent)+(txt.endsWith('\n')?'\n':'')).replace(/\n/g,eol));
 console.log(`${f}: name ${old} -> ${BRAND.package}`);
}
