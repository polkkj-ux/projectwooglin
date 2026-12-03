# CovWatch

CovWatch (built as *Covenant Monitor* at RedHawk Builds 2026).

CovWatch checks private credit borrowers against their loan covenants each quarter. It shows who is off track, by how many dollars, and the exact sentence of the agreement each result rests on. It then finds the cheapest way back into compliance, or sizes the smallest waiver to ask for. It is a prototype running on the challenge's synthetic dataset. Its results are signals for an analyst to review, not legal determinations of default.

## What it does

**Monitoring**
- Tests four covenants every quarter: leverage, debt-service coverage (DSCR), fixed-charge coverage (FCCR) and the current ratio.
- The lender sets each covenant's mode, for the whole portfolio or one borrower: tested every quarter, springing, or not applied. A springing test applies only when the revolver is drawn at or above a trigger (default: FCCR, at 35%).
- A test with missing inputs shows as "cannot calculate" and is never counted as passing. Duplicate or unreadable rows are flagged, not guessed.
- The portfolio overview lists the borrowers requiring attention, most urgent first, each with a one-sentence reason. It also marks the borrowers that moved into exception this quarter.
- Internal early-warning rules sit apart from the covenant terms: a passing test with under 5.0% headroom, or headroom that fell 5.0 points or more since last quarter. The lender can change both.
- Borrower Monitoring and Covenant Analysis views show every borrower and covenant by quarter, with headroom charts.
- Lenders can upload their own borrower CSV.

**Explanation**
- Every result comes in dollars: the shortfall when a test fails (BOR-01 is $12,000 short of its DSCR minimum), the headroom when it passes, and what would restore compliance.
- Each covenant links to the sentence in the loan policy that defines it, with its character positions and a SHA-256 hash, highlighted in the full document.
- Lenders can upload their own policy as TXT or PDF. A PDF is read on our server: its text directly, and scanned pages by OCR (up to 10 per upload). The reviewer sees the text, can correct it, and it is used only after they confirm they compared it with the signed agreement.
- A setup checklist flags a covenant whose definition is missing from the policy, or whose threshold in the data doesn't appear in the policy text.
- A Methodology page explains every formula and rule.

**Statements and covenant design**
- Reads a borrower's financial-statement PDF with LlamaExtract: each line item, the page it came from and a confidence score. Our code does every calculation.
- Visitors can read their own statements when the server has a LlamaCloud key. Uploads are capped at 6 pages and sent under a random name, after the visitor confirms the file isn't confidential. They are deleted from LlamaCloud as soon as they are read, and a daily cleanup removes any upload abandoned midway.
- An analyst confirms each value before any covenant test runs. Nothing is auto-accepted. A value with quoted text, or one a tie-out backs, is confirmed. A value located on a page without quoted text, which no tie-out covers, can instead be checked by eye on that page ("Checked on page N"). The result then says how many values rest on such checks. Values that fail a tie-out, or have no citation, can't be used.
- Tie-outs per quarter: the balance sheet balances, subtotals add up, and the computed figures match the borrower's covenant row.
- A warning appears when two different line items cite the same spot on the page, which is how a figure read from the wrong line can show up.
- Covenant Designer: reads a company's statements (CSV, or a PDF through the same review) and recommends a covenant package. Each limit leaves a cushion (default 25%), with a springing suggestion and draft term-sheet language.
- Compliance-certificate check (command line, no screen yet): checks a borrower's certificate arithmetic and its figures against the data, flags add-backs the policy doesn't allow, and compares the certified "in compliance" answer with the engine's result.

**Cure planning**
- For each borrower-quarter in breach, a Gurobi model finds the cheapest cure the agreement allows: new equity from the owners, early debt repayment, selling a division, or a mix. It also shows the cheapest plan without an asset sale, and with an equity cure only.
- When no cure works, it names the terms that block one (Gurobi's IIS). It then sizes the smallest waiver to ask the bank for (FeasRelax). For BOR-07 in Q3 2026 that is a 1.21x minimum current ratio.
- The exact covenant engine re-checks every plan and every waiver before it is shown. A plan one cent short is rejected.
- "Show model" lists the Gurobi version, parameters and a hash of the model file.

**Workflow and reporting**
- Reporting compliance tracker: shows whether each borrower's quarterly financials, compliance certificate and annual statements arrived on time, late or not at all, and how many quarters in a row. Lenders set the deadlines and the minimum statement quality, for the portfolio or per borrower. It is a separate signal and never changes a covenant result.
- Call prep: one printable page per borrower and quarter with the scorecard, trend, cure or waiver, reporting status and up to six questions to ask the owner, most serious first.
- Analyst review: a status (not reviewed, under review, reviewed) and a note for each borrower and quarter, kept in this browser only.
- Export findings: a CSV of every borrower and covenant for the selected quarter, with results, headroom, citations and review notes.
- Uploads are checked by size and by content, with a readable message when a file is too large or the wrong type.

## Try it

- **Live app:** https://covwatch.com (no sign-up)
- **Start with BOR-01:** open the app. In *Borrowers requiring attention*, choose **Investigate** on BOR-01. DSCR fell to 1.15x against a 1.20x minimum, which is $12,000 short. Open the cited policy sentence. Then look at [BOR-09's cure options](https://covwatch.com/app#cure-BOR-09/2026-Q3) and [BOR-03's call prep](https://covwatch.com/app#callprep-BOR-03/2026-Q2).
- **Demo video:** https://youtu.be/X_AlI08GCNU (recorded when the app was called Covenant Monitor)

## How it works

- **Frontend:** plain HTML, CSS and JavaScript in `public/`, with no build step. There are three pages: the product page `/`, the app `/app` and the statement review `/statements`. A strict Content-Security-Policy allows inline code, self-hosted fonts and images, and nothing else (apart from the click-to-play video).
- **Server:** one request handler, `handleRequest` in `server.js`. It runs locally with `node server.js` and on Vercel through `api/index.js`. The browser never calculates a covenant figure.
- **Covenant engine:** `lib/covenants.js` works in exact integer cents (BigInt), so a ratio exactly at its limit passes every time.
- **Policy citations:** each covenant is tied to the one sentence that defines it, stored as character offsets into the policy file plus a SHA-256 hash of that sentence, so anyone can check the quote.
- **Policy PDFs:** read on the server with pdf.js; pages that are only an image are drawn and read with Tesseract OCR (`lib/policy-pdf.js`). Wrapped lines are rejoined into sentences so the engine can cite them. No outside service is involved.
- **Statement reading:** LlamaExtract v2.5 only reads. `lib/statements.js` rebuilds the covenant inputs from confirmed values and runs the same engine. Once a job finishes, the server deletes it and its file from LlamaCloud. The browser keeps a signed copy of what was read (`lib/extraction-token.js`) for the confirmation step, so it can't alter any value, and nothing stays on LlamaCloud or on our server.
- **Cure planner:** a mixed-integer model in `opt/` (Python, FastAPI, Gurobi 13.0.3), in exact cents. Its constraints are leverage, DSCR, FCCR, current ratio, the cure cap, cure frequency and minimum liquidity. The Node side re-checks every plan with the covenant engine.
- **Name and links:** kept in `brand.json`. `npm run brand` copies the name into the pages.

## Real vs. synthetic

All borrowers and figures are fictional.

- **From the organizers:** `data/loan_covenants.csv` (9 borrowers, 4 quarters) and `data/documents/loan-policy.txt`, the challenge's synthetic dataset, unchanged. The quarters after the 30 September 2026 data date (Q4) are labelled a synthetic scenario. The other CSVs in `data/` belong to other challenges and aren't used.
- **Added by the team, also synthetic:** FCCR, current-ratio, revolver and reporting columns (`data/team/loan_covenants_extended.csv`), a policy addendum defining those covenants, sample statements, cure terms and a cure policy, and the statement and certificate PDFs (marked SYNTHETIC on every page).
- **Runs live:** the covenant engine, citations, policy upload (TXT, or PDF with OCR for scanned pages), the setup checklist, reporting, call prep and the Covenant Designer.
- **Computed ahead of time, locally:** cure plans, solved with Gurobi 13.0.3 and served from `data/cure_snapshot.json`. They are re-checked by the engine on every request, not re-solved. Statement extractions were made with LlamaExtract on 8 November 2026 and saved unedited. On the live site visitors can also upload their own statements, read by LlamaExtract when they upload them.

## How we verified it

- `npm test`: 144 automated tests. `python -m pytest opt/tests`: 16 tests for the cure model.
- Invariance tests prove the covenant and cure answers are byte-identical to an earlier baseline, so later features didn't change them.
- Every cure plan in the snapshot, and every plan from the live solver, is re-checked by the exact engine. Tests prove a plan one cent short is refused.
- Reconciliation tests tie the call-prep page, the reporting counts and the statement fixtures back to their source figures to the cent. A second, simpler leverage and DSCR check is compared with the engine on every row.
- OCR is tested on synthetic scanned PDFs: the engine must cite the same definition sentences from the OCR text as from the text version.
- All solver and LlamaCloud calls in the tests are mocked. The live LlamaExtract runs and the Gurobi snapshot were made separately and saved.

## Known limits

- **One EBITDA formula.** Real credit agreements each define EBITDA and its add-backs their own way. CovWatch uses one definition, from the fictional policy.
- **A small, uniform dataset.** Every borrower has the same limits (3.00x leverage, 1.20x DSCR), the same DSCR path (1.31x, 1.23x, 1.15x, 1.08x) and about $1.0–1.3M of debt.
- **A tax figure read from the wrong line.** In one statement run, cash taxes were cited from the income-tax-expense line. The amounts were equal, so no tie-out caught it. The review screen now warns when two line items cite the same spot, which catches this case. A wrong line elsewhere on the page still depends on the analyst reading the citation.
- **No real analyst has used the review screen.** Extraction has been tried only on clean, machine-made synthetic PDFs.
- **The live upload path.** Statement upload is on at covwatch.com, using a LlamaCloud project of its own on the free plan with no card, so the monthly credits are a hard cap. Upload and policy-parse requests are rate-limited to 5 a minute per visitor by the Vercel firewall. A 3-page statement uses about 75 of the free plan's 10,000 monthly credits. When the credits run out, uploads pause with a message until the monthly reset. Deleting after reading and the cleanup of abandoned uploads were checked against the real LlamaCloud on 3 December 2026 (`scripts/live-check-statements.mjs`).
- **Your own statements lean on eye checks.** The reader expects four quarterly columns of our line items. For a borrower outside the sample data, values located on a page without quoted text have nothing to tie out to, so the analyst checks them by eye. In the BOR-09 sample, reviewed as an unknown borrower, that is 26 of the 36 values the covenant row uses. An eye check is weaker than quoted text or a tie-out, and it is how a figure read from the wrong line could slip through, so the result names how many values rest on it. Such borrowers are tested against the sample policy's limits, not their own agreement's.
- **Policy uploads.** A policy upload (TXT or PDF) changes the cited definitions while each limit still comes from the data, stays in the browser tab, and switches cure plans off while it is in use. A live upload test is still to come.
- **Browser-only notes.** Review notes and early-warning rules live in one browser. There are no accounts, no shared storage and no audit log.
- **Cure plans are decision support, not legal determinations.** They count cash outlays only (no tax or time value) and use synthetic cure terms.
- **Policy PDFs and OCR.** OCR reads English only, up to 10 scanned pages per upload within a 20-second budget; a longer scan should be uploaded as the covenant section alone. Tables, columns and headings run into sentences can come out garbled, which is why the text is shown for review. OCR has been tried only on clean synthetic scans, not on real faxed or skewed pages.
- **Compliance certificates** have no review screen and one synthetic example.
- **Tested on:** Chromium at desktop and 390 px widths. iPhone Safari and Android Chrome are still to come.

## Team

Umaansh Parashar, William Sheeran, Kevin Polk and Luke Figge. Built in under 24 hours at [RedHawk Builds](https://redhawk-builds.vercel.app/), Miami's fintech hackathon (3rd place; Challenge 5, Investment Banking and Commercial Banking track), by directing Claude Code.

## Run it locally

Needs Node 22.13 or later.

```
npm install
npm test
npm run dev        # http://localhost:4180
```

Optional:
- **Statement reading:** put `LLAMA_CLOUD_API_KEY` in `.env` (see `.env.example`). Policy PDFs don't need it.
- **Live cure solving:** run the Gurobi service in `opt/` (Windows, licensed; see `opt/README.md`) and set `OPT_URL`. Without it, cure plans come from the saved snapshot.

Feature history, v5 to v17, is in `CHANGELOG.md`.
