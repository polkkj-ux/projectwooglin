// The Statements review page and the two small app.html changes (sidebar link, Designer PDF upload).
import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import {BRAND} from '../lib/brand.js';
const rd=n=>fs.readFile(new URL('../public/'+n,import.meta.url),'utf8');
const page=await rd('statements.html'),app=await rd('app.html');

test('statements page: v8 shell, no external resources, and every figure comes from the API',()=>{
 assert.ok(page.includes(`<title>Statements · ${BRAND.name}</title>`));
 assert.match(page,/--nav:#101A2B/);assert.match(page,/url\(\/fonts\/inter-400\.woff\)/);
 assert.doesNotMatch(page,/<script[^>]+src=|<link[^>]+stylesheet|https?:\/\/(?!www\.w3\.org)/,'no external scripts, styles or hosts (CSP)');
 for(const api of ['/api/statements/saved','/api/statements/extract','/api/statements/job','/api/statements/confirm'])assert.ok(page.includes(api),api);
 // The browser never computes a covenant number: no BigInt or ratio arithmetic on amounts in the page script.
 const js=page.match(/<script>([\s\S]*)<\/script>/)[1];
 assert.doesNotMatch(js,/BigInt|minor\(|\/api\/covenants/);
 new Function(js); // parses
});

test('statements page: review table, location-only treatment, count, saved label, run and links',()=>{
 for(const s of ['Line item','Quarter','Value','Page','Source (citation)','Confidence','Confirm'])assert.ok(page.includes(`'${s}'`)||page.includes(`['${s}'`),s);
 assert.match(page,/Located on page \$\{it\.page\} \(no quoted text\)/);
 assert.match(page,/icon\('pin',16,'p'\)/);assert.match(page,/icon\('quote',16,'q'\)/);   // different icons
 assert.match(page,/box x \$\{Math\.round\(b\.x\)\}/);                                     // bounding box shown
 assert.match(page,/Ties to: /);assert.match(page,/cs\.message/);                          // tie-out named; count at top
 assert.match(page,/Extracted offline with LlamaExtract on \$\{fmtDate/);
 assert.match(page,/\$\('pick'\)\.disabled=!\(S\.key&&\$\('okShare'\)\.checked\)/);          // upload only with a key and the visitor's confirmation
 assert.match(page,/'Run covenant tests'/);assert.match(page,/'\/app#borrower-'\+encodeURIComponent\(id\)/);
 assert.match(page,/disabled:!it\.confirmable/);                                           // unconfirmable values cannot be ticked
 assert.match(page,/sessionStorage\.setItem\('cm\.statements\.designer'/);
});

test('app.html: Statements link in the sidebar; Designer upload accepts PDF and takes confirmed line items back',()=>{
 assert.match(app,/h\('a',\{href:'\/statements'\},icon\('doc',18\),h\('span',null,'Statements'\)\)/);
 assert.match(app,/accept:'\.csv,text\/csv,\.txt,text\/plain,\.pdf,application\/pdf'/);
 assert.doesNotMatch(app,/api\/statements\/extract/,'the Designer never uploads directly: every statement PDF passes the notice on /statements');assert.match(app,/location\.href='\/statements\?for=design'/);
 assert.match(app,/sessionStorage\.getItem\('cm\.statements\.designer'\)/);
 assert.match(app,/if\(handoff\)recommend\(\);/);
 // The CSV path keeps its 1 MB limit, now shared with lib/limits.js (post1 Task 4).
 assert.match(app,/if\(f\.size>UPLOAD_LIMITS\.text\)return usay\(`Statement files up to \$\{fmtSize\(UPLOAD_LIMITS\.text\)\}/);
 assert.match(app,/'Use sample statements'/);
 new Function(app.match(/<script>([\s\S]*)<\/script>/)[1]);
});

test('public statement uploads: the LlamaCloud notice and confirmation sit by the button, the page limit matches lib/limits.js, confirm sends the sealed copy',async()=>{
 const {STATEMENT_MAX_PAGES}=await import('../lib/limits.js');
 assert.ok(page.includes(`<span id="maxPages">${STATEMENT_MAX_PAGES}</span> pages`),'static default equals the server limit');
 assert.match(page,/sent to LlamaCloud \(LlamaIndex\) to be read, under a random name, and deleted from LlamaCloud as soon as reading finishes\. This server keeps nothing\. Don’t upload confidential borrower data\./);
 assert.match(page,/<label class="chk" for="okShare"><input type="checkbox" id="okShare">These statements are synthetic, public or mine to share, and contain nothing confidential\.<\/label>/);
 assert.match(page,/\$\('pick'\)\.onclick=\(\)=>\{if\(\$\('okShare'\)\.checked\)\$\('file'\)\.click\(\);\};/);
 assert.match(page,/\{extraction:S\.extraction,name:S\.src\.name\}/);assert.doesNotMatch(page,/job_id:S\.src\.job_id/);
 assert.match(page,/r\.borrower_id==='UPLOAD'\?/);assert.match(page,/deleted from LlamaCloud after reading/);
 const landing=await fs.readFile(new URL('../public/index.html',import.meta.url),'utf8');
 assert.match(landing,/<span id="stmtUp">the live site has no extraction key, so upload is switched off and saved extractions are shown<\/span>/);
 assert.match(landing,/if\(j\.llama_configured===true&&Number\.isInteger\(j\.max_pages\)\)/);
});

test('eye check on the page: its own label, sent apart from confirmations, and named in the result',()=>{
 assert.match(page,/eyeMode\?`Checked on page \$\{it\.page\}`:'Cannot confirm'/);
 assert.match(page,/const body=\{confirmed:\[\.\.\.S\.confirmed\],checked_on_page:\[\.\.\.S\.eye\],/);
 assert.match(page,/of the values behind this result were checked by eye on the page\./);
 assert.match(page,/Treat this result as a first look, and recheck those values against the signed statements before relying on it\./);
 assert.match(page,/'Limits from the sample policy, not your loan agreement\.'/);
 assert.match(page,/values checked by eye`:''\}\)`/,'the Designer hand-off carries the count');
});
