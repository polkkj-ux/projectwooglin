# Route map

Which API routes the product calls, and which are organizer starter-pack leftovers.
Mapped at `34ef5cc` (v17, the commit the live site serves). All handlers are in `server.js`
(`handleRequest`) unless noted. `api/index.js` on Vercel calls the same `handleRequest`.

## Product features → routes

| Feature | Screen / file | Route(s) | Handler |
|---|---|---|---|
| Overview, borrower detail, covenant status (default data) | `public/app.html` (`load('/api/covenants')`) | `GET /api/covenants` | `server.js` → `lib/covenants.js` `monitorCovenants` |
| CSV upload, edited terms, uploaded policy (re-runs monitoring) | `public/app.html` `run()` | `POST /api/covenants` (`csv`, `policy`, `policy_name`, `settings`) | `server.js` → `lib/covenants.js` |
| **Policy upload** (TXT returned as-is; PDF read on the server: text layer with pdf.js, scanned pages with Tesseract OCR) | `public/app.html` `#upPol` | `POST /api/policy/parse`, then `POST /api/covenants` | `server.js` → `lib/documents.js` (`validateDocument`), `lib/policy-pdf.js` (`pdfToText`) |
| Policy text shown beside citations | `public/app.html` | `GET /api/policy` | `server.js` |
| **Terms / deadline editing** | `public/app.html` (`terms`, `rterms`, `applyTerms`) | No route of its own: sent as `settings` to `/api/covenants`, `/api/cure`, `/api/callprep`, and as `reporting_settings` to `/api/reporting`, `/api/callprep` | — |
| **Statement upload / extraction** | `public/statements.html`, and the PDF path of the Covenant Designer in `public/app.html` | `POST /api/statements/extract`, `GET /api/statements/job` | `lib/statements-routes.js` → `lib/statements.js` (LlamaExtract) |
| Saved extractions (no key) | `public/statements.html`, `public/index.html` | `GET /api/statements/saved`, `GET /api/statements/saved?name=` | `lib/statements-routes.js` |
| **Review / confirm screen** | `public/statements.html` (`/statements`) | page: `GET /statements`; `POST /api/statements/confirm` (`saved`, or `extraction`: the signed copy of a live job) | `lib/statements-routes.js`, `lib/extraction-token.js` |
| Cleanup of abandoned uploads (Vercel cron, daily) | none (`vercel.json` `crons`) | `GET /api/statements/cleanup` (needs `CRON_SECRET`) | `lib/statements-routes.js` → `lib/statements.js` `sweepUploads` |
| **Cure plan** | `public/app.html` `fetchCure` | `GET /api/cure` (default terms), `POST /api/cure` (overrides or custom terms) | `server.js` → `lib/cure.js` (Gurobi via `OPT_URL`, else `data/cure_snapshot.json`) |
| **Call prep sheet** | `public/app.html` `fetchCallPrep` | `GET /api/callprep`, `POST /api/callprep` (custom data/terms) | `server.js` → `lib/lmm-api.js` `callprepRoute` → `lib/callprep.js` |
| **Compliance tracker** | `public/app.html` `requestRep` | `GET /api/reporting`, `POST /api/reporting` | `server.js` → `lib/lmm-api.js` `reportingRoute` → `lib/reporting.js` |
| Covenant Designer (statements → recommended package) | `public/app.html` | `POST /api/recommend`, `GET /api/recommend/sample` | `server.js` → `lib/recommend.js` |
| Landing page live figures | `public/index.html` | `/api/covenants`, `/api/recommend/sample`, `/api/recommend`, `/api/reporting`, `/api/statements/saved`, `/api/cure` (BOR-09, BOR-07 Q3), `/api/callprep` (BOR-03 Q2) | as above |
| Health | none in the UI | `GET /api/health` | `server.js` |
| Pages and static files | — | `/`, `/app`, `/statements`, `/fonts/*`, `/assets/*`, `/favicon.svg` | `server.js` locally; Vercel serves `public/` |

## Starter-pack routes (no frontend caller)

Searched `public/` and every `fetch(`/`api(`/`getJSON(` call: none of these are called.

**Status: all removed in Task 3** (with the Supabase sign-in check, `lib/supabase.js`, `@supabase/supabase-js`, `@electric-sql/pglite`, `supabase/migrations/`, `tests/database.js`, `scripts/check.js`, `scripts/import-data.js`). They and any unknown `/api/*` path now return `404 {"error":"Route not found"}`.

| Route | Handler | Depends on | Tests |
|---|---|---|---|
| `GET /api/sample` | `server.js` → `lib/finance.js` `analyzeInvoices`, `data/invoices.csv` | — | `tests/core.test.js` "API demo, auth boundary, origin check and invalid CSV" |
| `POST /api/analyze` | `lib/finance.js` `analyzeInvoices` | — | same test |
| `POST /api/runway` | `lib/finance.js` `runway` | — | `core.test.js` tests `runway()` directly |
| `GET/POST /api/teams` | `server.js` | Supabase token (`lib/supabase.js`) | `core.test.js` (401 without token) |
| `POST /api/members` | `server.js` | Supabase | — |
| `POST /api/datasets/import` | `server.js` → `lib/supabase.js` `importRows` | Supabase | — |
| `POST /api/documents` | `lib/documents.js` `uploadDocument` | Supabase storage | — |
| `POST /api/documents/:id/parse`, `GET /api/documents/:id/result` | `server.js`, `lib/documents.js` | Supabase, LlamaParse | — |
| `POST /api/documents/text` | `lib/documents.js` `saveText` | Supabase | — |
| `POST /api/evidence/search` | `lib/citations.js` `searchEvidence` | Supabase | `core.test.js` tests `searchEvidence()` directly |
| `POST /api/findings` | `server.js` | Supabase | — |

(The handoff lists `/api/documents/:id/text`; the code has `/api/documents/:id/parse`, `/api/documents/:id/result` and `/api/documents/text`.)

## Findings that matter for Task 3

1. **No product feature depends on a starter route.** Policy upload uses `/api/policy/parse` + `POST /api/covenants`, both product routes.
2. **Shared module, though:** `lib/documents.js` serves both. The product needs `validateDocument`, `startParse`, `getParse`, `extractParseText` (policy parse, and `validateDocument` in `lib/statements.js` and `lib/statements-routes.js`). Only `uploadDocument` and `saveText` are starter code, and they are why `documents.js` imports `checked` from `lib/supabase.js`, which imports `@supabase/supabase-js`. So every product route currently pulls in Supabase transitively. Removing Supabase means trimming `documents.js`, not deleting it.
3. **Unknown `/api/*` paths return 401, not 404.** Any `/api/*` path not matched above falls through to the Supabase token check (live: `GET /api/teams` → 401 "Signed-in Supabase user token required"; so does `/api/anything`). After removal it should be a plain 404 JSON.
4. Other Supabase users: `scripts/check.js`, `scripts/import-data.js`, `supabase/migrations/`, `tests/database.js` (PGlite, not run by `npm test`).
5. Other starter-only code not tied to a route: `lib/sandboxes.js` (Stripe/Plaid) + `tests/sandboxes.test.js`; `lib/sources.js` `companyFacts`/`fredSeries` (but `requestJSON` from it is used by `documents.js`); `tests/datasets.test.js` (other challenges' datasets). `lib/finance.js` mixes product helpers (`minor`, `amount`, `ratio`, used by the covenant engine) with starter ones (`analyzeInvoices`, `runway`, `aging`, ...). Task 3 is scoped to routes; these are Task 7 candidates. **Removed in Task 7**, except what the product or a Challenge 5 check uses: `minor`, `amount`, `ratio` and `covenantCheck` (the independent leverage/DSCR cross-check in `tests/covenants.test.js`), `sha256`, `verifyCitation` and `requestJSON`.

**Update (2 Dec 2026, policy PDFs read on the server):** policy PDFs no longer go to LlamaParse. `lib/policy-pdf.js` reads the text layer with pdf.js and scanned pages with Tesseract OCR. Removed: `startParse`, `getParse`, `extractParseText`, the `GET /api/policy/parse/:jobId` poll route (now a plain 404) and `lib/sources.js` (`requestJSON` served only LlamaParse). LlamaCloud is now used only for statements (`lib/statements.js`).
