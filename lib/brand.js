// Product name and links, read from brand.json (the single source). Used by scripts and tests.
// The HTML pages carry the name as literal text, because the CSP allows inline scripts only and link
// previews (LinkedIn, Slack) read <title> and meta tags without running JavaScript. `npm run brand`
// copies brand.json into them; tests/brand.test.js checks they match.
import {readFileSync} from 'node:fs';
export const BRAND=JSON.parse(readFileSync(new URL('../brand.json',import.meta.url),'utf8'));
// Where visitor-facing links point: covwatch.com once it serves the site, the Vercel address until then.
export const visitorUrl=()=>BRAND.siteUrlLive?BRAND.siteUrl:BRAND.currentUrl;
