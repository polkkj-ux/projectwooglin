// Guided first visit on the landing page (post1 Task 6): the hero "Watch the demo" link, the 30-second path
// under the dashboard snapshot, and the click-to-load workflow video.
import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';
import {CSP} from '../server.js';

const html=await fs.readFile(new URL('../public/index.html',import.meta.url),'utf8');
const section=id=>{const i=html.indexOf(`id="${id}"`);assert.ok(i>0,id);return html.slice(i,html.indexOf('</section>',i));};
const h3=t=>[...t.matchAll(/<h3[^>]*>([^<]*)<\/h3>/g)].map(m=>m[1]);

test('hero: both buttons unchanged; the caption gains a "Watch the demo" link to the video section',()=>{
 assert.match(html,/<div class="ctas"><a class="btn btn-primary" href="\/app">Explore Live Demo<\/a><a class="btn btn-quiet" href="#how-it-works">How It Works<\/a><\/div>/);
 const note=html.match(/<p class="demo-note">([\s\S]*?)<\/p>/)[1].replace(/<[^>]+>/g,'');
 assert.equal(note,'Interactive demonstration · Synthetic financial data · ▶ Watch the demo');
 assert.match(html,/<p class="demo-note">[\s\S]*?<a href="#workflow-video">/);
});

test('the 30-second path sits right after the snapshot and reuses the page\'s own deep links and figures',()=>{
 const shot=html.indexOf('<figure class="hero-shot">'),path=html.indexOf('<nav class="path"'),platform=html.indexOf('<section class="sec platform"');
 assert.ok(shot>0&&shot<path&&path<platform,'hero snapshot, then the path, then the platform section');
 const strip=html.slice(path,html.indexOf('</nav>',path));
 assert.match(strip,/>The 30-second path</);
 const links=[...strip.matchAll(/<a class="tlink" href="([^"]+)">([\s\S]*?)<\/a>/g)].map(m=>[m[1],m[2].replace(/<[^>]+>/g,'')]);
 assert.deepEqual(links,[['/app#borrower-BOR-01','BOR-01: $12,000 short of its DSCR minimum'],['/app#cure-BOR-09/2026-Q3','BOR-09: the cheapest cure plan'],['/app#callprep-BOR-03/2026-Q2','BOR-03: the one-page call prep'],['#capabilities','See all eight features ↓']]);
 assert.match(strip,/<span data-k="short">\$12,000<\/span>/,'the shortfall refreshes from /api/covenants like the rest of the page');
 for(const [href,label] of [['/app#borrower-BOR-01','Open BOR-01 in the application'],['/app#cure-BOR-09/2026-Q3','Open BOR-09’s cure options'],['/app#callprep-BOR-03/2026-Q2','Open BOR-03’s call prep']])
  assert.ok(html.includes(`href="${href}">${label}<`),`the section below links ${label} to the same place`);
});

test('"all eight features": Detect, Quantify, Verify plus the five steps from the term sheet to the client call',()=>{
 const features=[...h3(section('platform')),...h3(section('capabilities'))];
 assert.deepEqual(features,['Detect','Quantify','Verify','Set the terms','Collect the reports','Read the statements','Find the cure','Prepare the call']);
 assert.deepEqual(h3(section('how-it-works')),['Detect the issue','Quantify the deterioration','Verify the evidence'],'the BOR-01 walkthrough repeats the same three, not new ones');
 assert.match(html,/See all eight features/);
});

test('the workflow video: between the walkthrough and the capabilities, and nothing from YouTube until play',()=>{
 const a=html.indexOf('id="how-it-works"'),v=html.indexOf('id="workflow-video"'),c=html.indexOf('id="capabilities"');
 assert.ok(a<v&&v<c);
 const sec=section('workflow-video');
 assert.match(sec,/<h2 class="h-display" id="videoH">Watch the full workflow\.<\/h2>/);
 assert.match(sec,/<p class="intro">The hackathon demo, recorded on this same synthetic dataset when the app was called Covenant Monitor\.<\/p>/);
 assert.doesNotMatch(html,/<iframe/,'no player in the page until the visitor presses play');
 assert.match(sec,/<button class="video-play" type="button"[^>]*>\s*<img src="\/assets\/s1\.webp"/,'the thumbnail is our own screenshot, so no request leaves the site');
 assert.match(html,/const VIDEO_ID='X_AlI08GCNU'/);assert.match(html,/'https:\/\/www\.youtube-nocookie\.com\/embed\/'\+VIDEO_ID/);
 assert.match(html,/f\.setAttribute\('referrerpolicy','strict-origin-when-cross-origin'\)[\s\S]*?f\.src=/,'referrer policy is set before src');
});

test('CSP: the only allowances beyond self-hosted assets are framing youtube-nocookie.com and the same-origin analytics script, identical locally and on Vercel',async()=>{
 const vercel=JSON.parse(await fs.readFile(new URL('../vercel.json',import.meta.url),'utf8')).headers[0].headers.find(h=>h.key==='Content-Security-Policy').value;
 assert.equal(vercel,CSP);
 assert.equal(CSP,"default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; font-src 'self'; img-src 'self'; connect-src 'self'; frame-src https://www.youtube-nocookie.com");
});
