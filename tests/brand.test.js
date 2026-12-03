// Rebrand (post1 Task 8): brand.json is the one source for the product name and links.
// These tests fail if a page, package.json or the cure planner drifts from it (fix: npm run brand).
import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {BRAND,visitorUrl} from '../lib/brand.js';
const rd=n=>fs.readFileSync(new URL('../'+n,import.meta.url),'utf8');
const PAGES=['public/index.html','public/app.html','public/statements.html'];

test('brand.json holds the name, package name and links',()=>{
 assert.equal(BRAND.name,'CovWatch');assert.equal(BRAND.package,'covwatch');
 for(const k of ['siteUrl','currentUrl','repoUrl','videoUrl'])assert.match(BRAND[k],/^https:\/\/[^\s]+[^/]$/,k);
 assert.equal(BRAND.siteUrl,'https://covwatch.com');
 // Visitor links stay on the Vercel address until covwatch.com is confirmed to serve the site.
 assert.equal(visitorUrl(),BRAND.siteUrlLive?BRAND.siteUrl:BRAND.currentUrl);
});

test('every page carries the brand.json name, recorded in <meta name="application-name">',()=>{
 for(const f of PAGES){const h=rd(f);
  assert.ok(h.includes(`<meta name="application-name" content="${BRAND.name}">`),f);
  assert.ok(h.includes(`>${BRAND.name}<`),`${f} shows the name`);}
 assert.ok(rd('public/index.html').includes(`<title>${BRAND.name} | ${BRAND.tagline}</title>`));
 assert.ok(rd('public/index.html').includes('<meta name="description" content="Flags covenant breaks, plans the cheapest cure with Gurobi'));
 assert.ok(rd('public/index.html').includes(`<meta property="og:site_name" content="${BRAND.name}">`));
 assert.ok(rd('public/app.html').includes(`<title>${BRAND.name}</title>`));
});

test('the subject sits next to the name: "Private Credit Intelligence" in the landing title and hero',()=>{
 const h=rd('public/index.html');
 assert.ok(h.includes(`<i aria-hidden="true"></i>${BRAND.tagline}</p>`),'hero kicker');
});

test('the former name appears only where history needs it: the video caption',()=>{
 for(const f of PAGES){
  const hits=[...rd(f).matchAll(new RegExp(`\\b${BRAND.formerName}\\b`,'gi'))].length;
  assert.equal(hits,f==='public/index.html'?1:0,f);
 }
 assert.match(rd('public/index.html'),/recorded on this same synthetic dataset when the app was called Covenant Monitor\./);
});

test('spelling: always CovWatch (or covwatch in package names and domains), never CovLight',()=>{
 const files=[...PAGES,'README.md','brand.json','lib/brand.js','scripts/apply-brand.mjs','docs/design-system.md','opt/app.py','package.json'];
 for(const f of files){const t=rd(f);
  for(const m of t.matchAll(/cov[\s-]?watch/gi))assert.ok(m[0]==='CovWatch'||m[0]==='covwatch',`${f}: "${m[0]}"`);
  assert.doesNotMatch(t,/covlight/i,f);}
});

test('README: the name, its history line, and links that follow brand.json (live site, video)',()=>{
 const md=rd('README.md');
 assert.ok(md.startsWith(`# ${BRAND.name}\n`));
 assert.ok(md.includes(`${BRAND.name} (built as *${BRAND.formerName}* at RedHawk Builds 2026).`));
 assert.ok(md.includes(`**Live app:** ${visitorUrl()} `),'live link is the visitor URL; when siteUrlLive flips, update the README links');
 for(const m of md.matchAll(/https:\/\/(redhawk-builds-hackathon\.vercel\.app|covwatch\.com)[^\s)]*/g))assert.ok(m[0].startsWith(visitorUrl()),`stale site link: ${m[0]}`);
 assert.ok(md.includes(BRAND.videoUrl));
 assert.equal([...md.matchAll(new RegExp(BRAND.formerName,'g'))].length,2,'former name only in the history line and the video note');
});

test('package.json, package-lock.json and the cure planner take their name from brand.json',()=>{
 assert.equal(JSON.parse(rd('package.json')).name,BRAND.package);
 const lock=JSON.parse(rd('package-lock.json'));assert.equal(lock.name,BRAND.package);assert.equal(lock.packages[''].name,BRAND.package);
 const py=rd('opt/app.py');assert.match(py,/"brand\.json"/);assert.match(py,/FastAPI\(title=f"\{PRODUCT_NAME\} cure planner"/);
});
