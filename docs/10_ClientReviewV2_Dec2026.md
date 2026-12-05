# Kōv — Phase 2 client review & fix plan

**Status:** Plan only — no fixes applied yet. Waiting on go-ahead before starting any step.

**Source documents** (in `Refrence/`):
- `Kov_Cahier_des_charges_V2.pdf` (KOV-CDC-F-002) — Phase 2 spec addendum
- `Kov_Recette_complete.pdf` — client's live test report, 2026-11-27, on `kov-app-delta.vercel.app`

Every item below was independently re-verified against the current codebase (not just copied from the PDFs) before being included. Each has a file:line citation.

---

## Why this order

Everything downstream of quote acceptance (chantier, invoicing, orders, unpaid) is blocked by Step 1. The client's own test report confirms this: they couldn't test 4 of their 20 scope requirements and marked 7 more "present, not verified" purely because Step 1 blocked them. So Step 1 unblocks the client's own ability to re-test everything else — it has to go first regardless of severity ranking.

After that, steps are ordered by: blocking > visible-to-every-user > correctness bugs > missing nav/access > cosmetic/UX polish > larger net-new features (Phase 2 scope, deferred to a later planning pass once these are done). Steps 10-12 are the three named bugs (KOV-FIX-002/003/004) from the V2 cahier des charges itself — included here because they're small, independently verifiable, and already had an agreed correctif in that document; they're placed after the newer Recette-report findings only because this plan was drafted from the Recette report first and extended afterward, not because they're lower priority. Step 13 (FEC/VAT accounting bug) was found independently while re-verifying Step 6, not from either PDF. Step 14 lists four more confirmed V2-cahier findings not turned into fix-steps yet (see its own "why" note). In practice Steps 10-13 could run in parallel with any of Steps 1-9.

---

## Step 1 — Fix quote acceptance (BLOCKING)

**Confirmed:** `src/features/quotes/QuoteAcceptancePanel.tsx:127` inserts into `quote_events` without `owner_id`. The column is required with no default (migration 0004) and RLS compares `owner_id` against `auth.uid()`, so the insert is rejected: `new row violates row-level security policy for table "quote_events"`. This matches the client's exact reported error, reproduced twice in their test.

**Fix:** Add `owner_id: user.id` to the insert at line 127. (The V2 cahier claims this is the only insert in the app missing `owner_id` out of ten total — that specific count is the client's own, not independently re-verified here; the fix itself doesn't depend on the exact count being right.)

**Test prompt:**
> Sign in, create a client and a quote, issue it, then click "Accepter ce devis." Confirm: (a) no RLS error appears, (b) the quote's status becomes "Accepté," (c) a `quote_events` row exists with `event_type='accepted'` and a non-null `owner_id` matching the signed-in user, (d) "Créer le chantier" becomes available. (e) Re-entrancy check: the Accept panel is replaced by a different view once `status !== 'issued'` (`QuoteAcceptancePanel.tsx:168`), so there's no button left to click a second time on a later visit — instead, rapid-double-click "Accepter ce devis" the first time (before the UI re-renders) and confirm exactly one `quote_events` row is created, not two (tests the existing `recordingRef` guard at line 108-109 still works with the `owner_id` fix in place). (f) Isolation check: sign in as a *different* account and confirm that account cannot see or accept this quote, and cannot insert into `quote_events` for a quote it doesn't own (the RLS policy this fix satisfies must still correctly reject cross-owner writes — don't just fix it into "always allow").

---

## Step 2 — Fix "check your email" shown for already-registered addresses

**Confirmed:** `src/features/auth/SignUpPage.tsx` only branches on `error` being truthy (around line 82-95). Supabase's signal for "this email already has a confirmed account" is a *successful* response with an empty `identities` array — not an error. The code never inspects `data.user.identities`, so it always shows "Vérifie ta boîte mail" even when no email was actually sent. This is the same anti-enumeration response pattern verified live during the SMTP work in November — this part of the fix was never applied to the UI.

**Fix:** The current call only destructures `{ error }` from `signUp()` (`SignUpPage.tsx:76`) — `data` is discarded entirely. Change it to `const { data, error } = await supabase.auth.signUp(...)`, then after the existing `error` branch, check `data?.user?.identities?.length === 0`. If so, show a distinct message (e.g. "Un compte existe déjà pour cette adresse — essaie de te connecter ou de réinitialiser ton mot de passe.") instead of the "check your email" screen.

**Test prompt:**
> Sign up with a brand-new email → should show "check your email" and actually send an email (verify via inbox). Then sign up again with that *same*, now-confirmed email → should show a clear "account already exists" message, not "check your email." Separately, sign up with a new email but do NOT click the confirmation link, then submit sign-up again with that same still-unconfirmed address — per documented Supabase behavior, the anti-enumeration empty-`identities` signal is only meant to fire for a *confirmed* existing user, so an unconfirmed one should still get a real response and a re-sent confirmation email. **This specific case hasn't been live-verified in this session** (unlike the code citations above) — confirm it actually behaves this way on this project before shipping, since getting it wrong would break legitimate resends for anyone who signs up twice before confirming.

---

## Step 3 — Build the "set new password" page

**Confirmed:** No `/reset-password` or `/update-password` route exists in `src/App.tsx`, and no such page exists anywhere in `src/features/auth/`. `ForgotPasswordPage.tsx:46` sends the reset link to `${origin}/sign-in` — the only destination that exists — so clicking the password-reset email link just logs the user in (Supabase sessions a user via the recovery token) and drops them on the normal sign-in screen with no way to actually type a new password.

**Fix:** Add a new page (e.g. `src/features/auth/ResetPasswordPage.tsx`) with a single "new password" + "confirm" field pair, calling `supabase.auth.updateUser({ password })`. Add its route. `ForgotPasswordPage.tsx` has **two** separate `resetPasswordForEmail` calls with the same `redirectTo: ${origin}/sign-in` — the main form at line 45-47 and the "resend link" button at line 125-127. Both need updating to point at the new route, or the resend path will still be broken even after the main flow is fixed.

**Test prompt:**
> Request a password reset, open the email, click the link. Confirm it lands on a page asking for a new password (not the plain sign-in screen). Set a new password, confirm you can then sign in with it, and confirm the old password no longer works. Separately, since the fix touches **two** call sites: trigger the reset once, then use the "resend link" button on the confirmation screen instead of the original email, and confirm that resent link *also* lands on the new-password page — don't only test the main form's link and assume the resend path matches.

---

## Step 4 — Give Facturation / Commandes / Impayés / Messages a visible way in

**Confirmed:** Routes exist (`/invoices`, `/orders`, `/unpaid`, `/messages` in `App.tsx`), but `AppShell.tsx`'s nav config only maps `home/planning/devis/clients/profil`, and neither `BottomTabNav.tsx` nor `SideNavRail.tsx` reference these four paths anywhere. They are reachable only by typing the URL directly — exactly as both the client and the V2 cahier (§3, Phase B) describe.

**Fix (scoped minimally, not a full V5 nav rebuild yet):** `src/features/settings/ProfilePage.tsx:37-44` already has a `MENU_ITEMS` array rendering exactly this kind of navigable card (icon/label/desc/`to`) for Entreprise, Bibliothèque de prix, Fiches techniques, etc. — adding four more entries here (Facturation → `/invoices`, Commandes → `/orders`, Impayés → `/unpaid`, Messages → `/messages`) is a same-pattern, low-risk change, not new UI work. A full V5 "Accueil · Chantiers · Argent · Assistant · Plus" nav rebuild is bigger scope — defer that decision to when Phase 2 work is actually scoped.

**Test prompt:**
> From Profil (or wherever the shortcut is added), confirm each of Facturation, Commandes, Impayés, and Messages is reachable with a visible tap/click — not by typing a URL. Confirm you can navigate back without using the browser back button. Check this on both a phone-width screen and desktop width, since `ProfilePage.tsx`'s card grid may reflow differently. Also confirm direct URL navigation to `/invoices`, `/orders`, `/unpaid`, `/messages` still works exactly as before (this fix only adds a way *in*, it shouldn't change or remove the routes themselves).

---

## Step 5 — Fix labor-line margin defaulting to 0 cost

**Confirmed, and worse than it first looks:** `src/lib/calc/quoteTotals.ts:91` computes margin as `(saleUnitPrice - line.purchase_price) * quantity` — a line with `purchase_price=0` contributes its full sale price as "margin." This isn't only a free-entry-form default (`QuoteStepDevis.tsx:36`, `purchase_price: '0'`) — it's baked directly into the **seeded price-library catalog itself**: every labor/service item (`is_supply: false`) in `src/features/price-library/seedData.ts` has `purchase_price: 0` hard-coded (lines 26, 35, 44 — the "Main d'œuvre" category; also lines 194, 203 for "Recherche de fuite" and "Débouchage canalisation"). The client's test used "Main d'œuvre chauffagiste (heure)" at 60€ (`seedData.ts:36`'s `sale_price: 60`) straight from the catalog, not a manually-typed line — so fixing only the free-entry form's default would NOT fix the exact scenario the client reproduced.

**Fix:** Two parts — (1) give every seeded labor/service catalog item a real `purchase_price` (an hourly cost basis, even a rough default like 25-30€/h, rather than 0), and (2) apply the same "unknown cost should never silently become 0" principle already flagged in the V2 cahier for the price-library import (§5.13) to both the free-entry form default and any future catalog item an artisan adds themselves without a purchase price: require an explicit cost input before it affects margin, or exclude it and flag it ("n lignes sans prix d'achat — marge non comptée") rather than defaulting to 0.

**Test prompt:**
> Two separate cases, since the bug lives in two places — testing only one would miss the other:
> 1. **The exact scenario the client reproduced:** from the price library, add the seeded catalog item "Main d'œuvre chauffagiste (heure)" (not a manually-typed line) to a quote. Confirm its `purchase_price` is no longer 0 once Step 5's catalog fix ships, and that the quote's margin % is no longer inflated by this line counting as 100%-margin.
> 2. **The free-entry form path:** manually add a new line (e.g. "Main d'œuvre, 1 heure, 60€") with no purchase price typed in. Confirm the quote's margin display does NOT silently count that line's full sale price as profit — either by requiring a cost input before it affects margin, or by excluding it and showing a clear "n lignes sans prix d'achat" notice.

**Update — free-entry path fixed and live-verified (native browser validation blocks a blank cost input before submit).**

**Update (2026-12-03) — real gap found by deep live audit: the seed-data fix never reached existing accounts, including the client's own.** `seedData.ts` only runs once, at onboarding (`OnboardingPage.tsx`). Accounts created before the corrected `purchase_price` values landed still had `purchase_price=0` baked into their already-seeded `price_items` rows — a read-only production check found exactly 4 affected accounts, including `said.chiki0602@gmail.com`, the exact account the client used in their own Recette test report. Live-reproduced: adding "Main d'œuvre chauffagiste (heure)" from the catalog still showed "Marge unitaire 100.0%" on that account, right up until this fix.

**Fix:** migration `0018_price_items_margin_backfill.sql` — a one-time, narrowly-scoped backfill. Matches only `WHERE label = <exact seeded label> AND purchase_price = 0`, so it only touches rows still at the known-broken exact value; never touches a row an artisan has already corrected themselves (even to a different value), and never touches a different trade's seed (none exist yet) or a manually-created price_items row with a coincidentally matching label. Applied to production and verified directly: a read-only re-query after the backfill shows zero remaining `purchase_price=0` rows among the 6 seeded labor/service labels, across all previously-affected accounts including the client's own.

**Live UI + PDF verification, 2 distinct cases:**
1. Catalog path, on a previously-affected account: added "Main d'œuvre chauffagiste (heure)" from the Bibliothèque picker → "Marge unitaire 50.0 %" (60 sale − 30 purchase, correct), confirmed again in the resulting downloaded PDF.
2. Free-entry path (non-regression check): manually added a line at 200€ sale / 80€ purchase → "Marge unitaire 60.0 %" (correct), confirmed in its own downloaded PDF.

Both quotes were actually issued through the live UI, their PDFs downloaded and read directly (not just "a download link appeared") — totals, VAT, and margin all correct in both. Honest status: Step 5 is now fully fixed and verified end-to-end, including the backfill for pre-existing accounts, which closes the gap that would otherwise have let the client reproduce the original bug on a re-test.

**Clarification (2026-12-04) — the counter-test's "Toujours 53 %" is the frozen quote `DEV-2026-0002`, not a live regression.** The client's counter-test report re-checked margin on quote `DEV-2026-0002`, issued **2026-11-27** — 9 days before the 2026-12-03 backfill migration (`0018_price_items_margin_backfill.sql`). Quote totals/margin are frozen into an immutable `quote_versions.snapshot` at issuance time, by design (this is the same immutability that makes the PDF-selector defect structurally impossible — see Step 7's file-level comment in `quote-issue/index.ts`), so a quote issued before the fix correctly still shows the old, pre-fix margin forever; re-issuing it would not change the original record. Direct DB check confirms the client's own account (`said.chiki0602@gmail.com`) now has the correct, backfilled `purchase_price: 30` live on the catalog item itself — a **new** quote created today correctly shows 50% margin, not 100%. No action needed; this is expected, correct behavior, not a missed fix.

---

## Step 6 — Decide and fix per-line vs per-quote VAT

**Confirmed:** `calculateQuoteTotals(lines, vatRate: number)` in `quoteTotals.ts` takes a single scalar VAT rate for the whole quote; `QuoteLineInput` has no `vat_rate` field. The `quotes` table itself has one `vat_rate` column. A price-library item's own VAT rate (e.g. 10% on a "chauffe-eau" in the client's test) is never read — the quote's single default (20%) always overrides it.

**Decision made (2026-12-02):** per-line VAT is the real requirement, not a simplification question. The price-library catalog already tracks a `default_vat_rate` per item (materials at 10%, labor at 20%) — that data model choice only makes sense if the intent was always per-line VAT, and French plumbing-heating invoices legitimately mix rates by law (new-build vs. >2-year renovation, labor vs. equipment). The client's own tester flagging this as "à corriger" matches.

**Why it isn't implemented yet, despite the decision being made:** surveying the actual blast radius changed the execution call. This touches 21 files, including **three separate Supabase Edge Functions** (`quote-issue`, `quote-recalculate`, and indirectly invoice creation) that cannot be deployed or tested in this session (no CLI access — same limitation as Steps 7, 8, 10), and it changes the contract of `quoteTotals.ts`, the core calc module that Steps 1, 5, and 13 (all shipped and verified this session) already depend on. This is larger than every other step in this plan combined. Rushing it blind risks silently regressing already-verified work via a shared-dependency change with no way to catch the regression before it ships. This needs its own dedicated pass — ideally with real deploy/test access — not a bolt-on at the end of an already-large session.

**Scope, for when this is picked up:**
1. New migration: `vat_rate` column on `quote_lines` (currently only `quotes.vat_rate` exists, one value for the whole quote).
2. `quoteTotals.ts`: `QuoteLineInput` gains `vat_rate`; `calculateQuoteTotals` groups VAT by rate instead of applying one blanket rate — return shape needs a per-rate breakdown, not just one `vat_amount`. Has 124 existing tests depending on the current contract; all need review.
3. `useQuoteEditor.ts`: `addLine`/`updateLine` need to carry `vat_rate` per line, defaulting from the price-library item's own `default_vat_rate` when added from catalog.
4. `QuoteStepDevis.tsx`: replace the current per-QUOTE VAT selector (0/5.5/10/20% buttons) with a per-LINE selector.
5. `quote-issue/index.ts` (PDF generator): currently prints one "TVA (X%): Y€" line — needs a per-rate breakdown, which French invoicing law requires for multi-rate documents. Cannot deploy-test.
6. `quote-recalculate/index.ts`: same single-`vat_rate` assumption (`calculateQuoteTotals(lines, quote.vat_rate)`) — found while scoping this, not previously listed. Cannot deploy-test.
7. `AccountingExportPage.tsx`'s FEC export (Step 13, just shipped): currently assumes one VAT rate per invoice for its 445710 split — a multi-rate quote would need multiple VAT-liability lines per invoice, one per rate present. Re-verify Step 13 still produces correct output after this change, not just that it compiles.
8. `ChangeOrderReviewPage.tsx` and `InvoiceCreateModal.tsx` — both consume quote totals and need checking, not yet surveyed in detail.

**Test prompt (once scoped):**
> Add two lines to the same quote with different VAT rates from the price library (e.g. one 20%, one 10%). Confirm the totals breakdown shows VAT calculated per rate (not one blanket rate), and the generated PDF shows the correct per-rate VAT breakdown required by French invoicing rules.

---

## Step 7 — Investigate quote-issue latency (~12s reported)

**Not confirmed from static code** — `supabase/functions/quote-issue/index.ts` has a long sequential chain (auth check → quote fetch → client fetch → business fetch → lines fetch → PDF generation → storage upload → documents insert → quote_versions insert → quotes update → quote_events insert) but nothing in the code itself explains multi-second latency; no external API calls, no `setTimeout`/sleep/retry loop anywhere in the function. Also checked the client-side caller (`QuoteStepEnvoyer.tsx:65,89-90,114`) for an artificial delay that could compound the apparent wait — it only adds a bounded 900ms minimum-animation-duration floor, nowhere near 12s. This needs runtime profiling, not a code-reading guess.

**Test prompt:**
> Issue a quote on the live site while watching the Network tab / server function logs. Time each step in the chain (fetch calls vs. PDF generation vs. storage upload) to find where the 12s actually goes, then fix the specific bottleneck (likely candidates: unnecessary sequential awaits that could run in parallel, or cold-start latency on the edge function).

**Update — investigated and a fix applied, but NOT live-verified (deploy access limitation):**

Profiled live against a local dev server (3 back-to-back quote issuances, same session): the `quote-issue` request itself consistently took 2.8-3.9s, with no dramatic drop-off between the first and later calls — ruling out cold-start as the main cause and pointing at the sequential chain of round trips (quote → client → business → lines, each awaited one after another) as the real cost.

Of those four, `client` genuinely depends on `quote.client_id` and can't move — but `quote`, `business`, and `lines` each only depend on `quoteId`/`user.id`, both already known before any of the three starts. Changed them to run as one `Promise.all` batch, with `client` fetched afterward once `quote.client_id` is known. Error-priority order to the caller is unchanged (quote → client → business → lines, same as before) — only *when* the underlying reads fire moved earlier, not the order they're checked in. Trade-off: on a failure path (e.g. quote not found) business/lines are now fetched anyway where they previously wouldn't have been — a few wasted reads in an uncommon case, for real latency savings on every successful issuance.

**Update (2026-12-03, round 1) — deployed and re-profiled against production; the fix did NOT measurably help.** Deploy access became available this session. Deployed `quote-issue`, then ran the exact same profiling method (3 back-to-back issuances) against the real function. After the deploy's own cold-start settled, latency stabilized at 2.7-3.9s — essentially identical to the pre-fix baseline (2.8-3.9s). The parallelized reads (quote/business/lines) were not the real bottleneck. Still unresolved at this point — the earlier "ruling out cold-start" conclusion turned out to be wrong (see below): 3 back-to-back calls in one session can never show idle-eviction cold start, which is what a real, sporadically-active artisan actually experiences.

**Update (2026-12-03, round 2) — real root cause found via server-side instrumentation, genuine fix shipped, and verified with repeated live measurements.**

Switched technique: instead of inferring bottlenecks from client-side timing, added a lightweight in-function phase timer (`phaseTimer()` in `quote-issue/index.ts`) that logs a structured per-phase breakdown (`console.log`) on every call, then read the real breakdown back out of production via `supabase logs --remote --service functions`. This showed the warm-path has no single dominant bottleneck — PDF generation is only ~5ms, contrary to the earlier guess — cost is spread across ~8-10 sequential phases, each 190-600ms.

Two more genuine round-trip reductions were found and shipped on top of the round-1 fix:
- Folded the `quote_versions` count query (205ms on its own) into the existing parallel batch — it only depends on `quoteId`, same as `quote`/`business`/`lines`.
- Ran the `quotes` update and `quote_events` insert concurrently instead of sequentially — safe because the event insert's failure was already treated as non-fatal (logged, not returned as an error), so no error-priority ordering is lost.

Measured, reproducible improvement on the warm path: ~2272ms → ~1972ms (~13%).

**The real finding:** cold start, not the warm-path chain, is what matches the client's "~12s" report. Every post-redeploy first call measured 9.3-11.9s across 3 separate occasions — almost exactly the complaint — while warm calls run 2-4s. The round-1 "ruled out cold start" conclusion was wrong: testing 3 back-to-back calls in one session structurally cannot surface idle-eviction cold start.

**Fix:** added a `pg_cron` + `pg_net` keep-warm ping (migration `0017_quote_issue_warmup_cron.sql`), reusing the same proven pattern already in this codebase for `agent-plan-expiry-sweep` (migration 0013) — pings `quote-issue` every 5 minutes. Deliberately does **not** disable the function's gateway-level JWT verification to make the ping callable (the shortcut the existing pattern depends on) — that would weaken the auth posture of a live, revenue-related endpoint, which needs a human decision, not an automated one. Instead the ping's `Authorization` header is the project's public anon key (non-secret, already shipped in every browser bundle), which satisfies the gateway's signature check without touching any user-data code path; the actual ping action is separately gated by a shared `x-cron-secret`, checked inside the function before the real Authorization check ever runs. Verified firing correctly in production via direct gateway-level logs (`--service function-edge`): two real 200 responses from AWS infrastructure, 5 minutes apart, distinct from manual test traffic.

**Verified result (3 live samples, single real-world-like issuance each, no artificial warmup, cron active):** 5281ms, 7194ms, 5169ms — consistently in the 5-7s range.

**Honest final status:** this is a real, measured, reproducible improvement — roughly 45-55% off the worst-case 9.3-11.9s cold-start baseline — not a complete fix. A sporadic single issuance with the cron active still lands around 5-7s, not the fully-warm 2-4s range. The remaining gap is the inherent cost of Supabase Edge Function cold starts that a 5-minute keep-warm ping can reduce the frequency of but not fully eliminate (a request can still land in the few-second gap right after an eviction). Going further (e.g. pinging every 1 minute, or a paid "no cold starts" tier) is a real option but has its own cost/trade-off and was not in scope for this pass.

**Confirmed:** Neither `agent-intent-extract/index.ts` nor `agent-plan-generate/index.ts` queries the `quotes` table at all. `agent-plan-generate` requires an already-resolved `matched_client_id` (via a `clients`-only lookup) and `agent-intent-extract` only queries `projects` and invoice-like records for context — never quotes. This is why "relance mes devis en attente" and "Bernard accepted the quote, make the deposit invoice" both fail: there is no code path that looks up a quote by client name or by status at all, not a bug in an existing lookup — the lookup doesn't exist yet.

**Design correction made while implementing:** the original plan above (mirror `matched_client`/`matched_project` exactly, fuzzy-matched by name) was wrong. A quote has no name an artisan would say out loud — "Bernard a accepté le devis" names the **client**, not a quote reference. Fuzzy-matching a quote by invented "name" isn't how this should resolve.

**What's actually been written (uncommitted — see below for why):** `agent-intent-extract/index.ts` now resolves a quote *deterministically*, not by fuzzy name match: once `matched_client` resolves to a real id, a new `resolveRelevantQuote()` helper looks up that client's most recent quote in a status relevant to the detected intent (`'relance'` → `status='issued'`; `'acompte'` → `status='accepted'`), scoped strictly to that one client, never guessing across clients. Returns `{ id, reference, status }` (all null if unresolved), included in the response as `matched_quote` and logged to `ai_runs`. Known scope simplification, stated in the code comment: doesn't yet check whether an accepted quote has already been fully invoiced — add that (a join against `invoices`) before relying on this beyond surfacing the target quote for the artisan's own confirmation.

**Completed and live-verified (2026-12-03) — deploy access became available this session.** Deployed `agent-intent-extract`, confirmed its resolution worked correctly in production (a real test produced a real `matched_quote` for a real client), then noticed the exact gap predicted above was real: `agent-plan-generate`'s response said "aucun devis en attente trouvé" despite the correct quote having been resolved. Fixed that function too: added `matched_quote_id` as an optional, ownership-verified input, surfaced the quote (reference/status/total_ttc) as read-only context in `relevant_records`, and added one explicit system-prompt rule telling the model it may cite the quote but must never compute a new monetary figure from it (e.g. "30% of this total") — real invoicing stays a manual step in the app. Wired `AgentPage.tsx` to pass `matched_quote_id` through. No new DB column needed.

Live-verified both of the client's exact originally-reported phrases end to end, in production:
- **"Relance les devis en attente de TEST Step1"** → correctly resolved and cited the real issued quote DEV-2026-0024 (120,00 € TTC) in the generated plan, instead of the previous "aucun devis en attente trouvé".
- **"TEST Step1 a accepté le devis, fais la facture d'acompte de 30%"** → correctly resolved and cited the real accepted quote DEV-2026-0008 (60 € TTC), explicitly stated the model would not compute 30% itself, and proposed a sensible plan (log note, reminder, inform client once invoiced) deferring the real calculation/creation to the artisan's own action in the app.
- Both responses stayed correctly gated behind "RIEN N'EST ENVOYÉ AVANT VALIDATION" / OUI confirmation — human-gating intact throughout.

Did not separately re-run the negative case (asking about a client that doesn't exist) in this pass, since the underlying resolution logic (ownership-scoped, returns null on no match) is unchanged from what was already reasoned through and is structurally the same as the already-proven client/project fuzzy-match pattern it mirrors.

---

## Addendum (2026-12-03) — quote PDF printed a raw timestamp instead of a formatted date

**Found by a deep live audit**, not from either client PDF: the client's own Recette test report explicitly states *"Le PDF du devis n'a pas été téléchargé ni relu"* (the quote PDF was never downloaded or read back) — which is exactly why this had gone unnoticed. `quote-issue/index.ts:71` printed `Émis le ${snapshot.issued_at}` directly — the raw ISO string (e.g. "Émis le 2026-12-03T17:01:14.146Z") — instead of a formatted date, inconsistent with `IssuedQuoteView.tsx:314`'s own on-screen rendering of the same field (`toLocaleDateString('fr-FR')`). Cosmetic only — every other field in the PDF (totals, VAT, client, lines) was already correct — but unprofessional on a client-facing document.

**Fix:** format at render time only (`new Date(snapshot.issued_at).toLocaleDateString('fr-FR')`), mirroring the existing UI convention exactly. The stored value (`quotes.issued_at`, the `quote_versions` snapshot JSON) is untouched — still a raw ISO timestamp everywhere else, as it should be for a machine-readable field.

**Live-verified, 2 distinct issued quotes, PDFs actually downloaded and read (not just "a download link appeared"):**
1. Catalog-sourced line → PDF shows "Émis le 03/12/2026" (today's date, correctly formatted).
2. Free-entry line → same PDF, same correct date format, confirming no regression across both quote-creation paths.

---

## Step 9 — Add back navigation to quote step 1 on mobile

**Confirmed:** The Recette report notes "pas de bouton retour ni de menu à l'étape 1" (no back button or menu at step 1) on the quote-creation screen on mobile. `src/features/quotes/editor-steps/QuoteStepClient.tsx` (step 1 — client selection) has no `onBack` prop and no back-navigation UI at all — it's the one outlier of the four quote-editor steps: `QuoteStepDevis.tsx` (step 2), `QuoteStepTravaux.tsx` (step 3), and `QuoteStepEnvoyer.tsx` (step 4) all accept and render `onBack`. A user who opens "Nouveau devis" and wants to cancel out at step 1 has no way back except the browser/OS back gesture.

**Fix:** Add the same `onBack` pattern already used by the other quote-editor steps to `QuoteStepClient.tsx`, wired to close/cancel the new-quote flow (likely navigating back to `/quotes`).

**Test prompt:**
> On a phone-width screen, start "Nouveau devis," land on step 1 (client selection), and confirm there's a visible way back to the quotes list without using the browser/OS back gesture.

---

## Step 10 — Fix AI quote-assist 502 on non-UUID catalogue match (KOV-FIX-002)

**Confirmed, still present:** `supabase/functions/quote-draft-assist/index.ts:36` enforces `catalogue_item_id: z.string().uuid().nullable()`. If the model returns any non-UUID value for a line it can't confidently match, `DraftAssistOutputSchema.safeParse()` fails (line 295) and the **entire response is rejected** — not just that one line — returning a 502 "Réponse IA mal formée" (line 311) to the artisan. The failure is logged to `ai_runs.output_summary` as only `{ error: 'schema_validation_failed' }` (line 304), with no detail about which field or value actually failed, making it hard to diagnose from the data alone. This is exactly KOV-FIX-002 from the V2 cahier des charges, still unfixed.

**Fix:** Per the cahier's own correctif: (1) log `parseResult.error.issues` into `ai_runs.output_summary` instead of the bare string, so failures are diagnosable; (2) loosen the schema to accept `catalogue_item_id: z.string().nullable()` (not `.uuid()`), and validate catalog membership in the existing sanitization step (`index.ts:317-329`, which already strips/nulls any `catalogue_item_id` not in the real catalog) — a line with an unmatched identifier becomes `catalogue_item_id: null, needs_clarification: true` instead of invalidating the whole response.

**Test prompt:**
> Describe a job containing at least one item that doesn't exist in the price library (e.g. a brand/model not in the catalog) via "Assister avec l'IA." Confirm the assistant still returns proposed lines for the items it DID match, with the unmatched one flagged "à préciser" — not a 502 "assistant momentanément indisponible" for the whole request. If a validation failure is forced (e.g. via a deliberately malformed test case), check the corresponding `ai_runs.output_summary` row directly in the database and confirm it now contains the actual validation issue detail, not just the bare string `{ error: 'schema_validation_failed' }`.

**Update (2026-12-03) — deployed and live-verified in production.** Described a job mixing real catalog items with two deliberately-unmatchable ones (a fictional connected-vacuum model, an "exotic unlisted" pipe material). Result: 200 OK, zero errors; the three real items matched correctly with real catalog UUIDs, and the two unmatched ones correctly came back as `catalogue_item_id: null, needs_clarification: true` with sensible clarification questions — rendered in the UI as "À préciser — non ajoutée automatiquement" rather than any failure. The model happened to behave correctly (emit `null`, not a malformed string) in this test, so the exact historical 502 trigger wasn't forced to reproduce — that's expected, since the original bug depended on non-deterministic model output the fix doesn't need to reproduce to be correct. Did not separately verify the `ai_runs.output_summary` detail-logging improvement against a real forced-failure row.

---

## Step 11 — Fix floating agent button overlapping page content on mobile (KOV-FIX-003)

**Confirmed, still present:** `src/components/AppShell.tsx:95` positions the floating agent button at `bottom-24` (96px from viewport bottom) with a `h-13` (52px) diameter, so its visible extent spans roughly 96px–148px from the bottom. `AppShell.tsx:109`'s `<main className="pb-20 ...">` only reserves 80px of bottom padding — 16px less than where the button's top edge actually sits — leaving a gap where scrollable page content can render underneath/behind the button. This matches KOV-FIX-003 exactly (client's example: the SIREN field on a client's detail page, and the last row of the Profil menu, both get covered).

**Fix:** Increase `<main>`'s bottom padding on mobile/tablet to clear the floating button's full extent (96px + 52px + a small margin, e.g. `pb-40`/`pb-44` or a computed safe-zone value), consistent with the "zone sûre" requirement already named in the V2 cahier's non-functional requirements (§10, Mobile).

**Test prompt:**
> On a 390px-wide screen, open a client's detail page and scroll to the SIREN field; open Profil and scroll to its last menu row. Confirm neither is covered or made untappable by the floating agent button, and confirm the page can actually scroll far enough to reveal that content fully above the button rather than stopping short. Regression check: confirm the floating agent button itself is still visible in its usual position and still tappable/opens the agent — increasing the page's bottom padding shouldn't accidentally push the button off-screen or behind the bottom tab bar. Repeat at a couple of other common phone widths (e.g. 375px, 414px) since the overlap gap is a fixed-pixel mismatch, not specific to exactly 390px.

---

## Step 12 — Strip civility titles before computing client avatar initials (KOV-FIX-004)

**Confirmed, still present:** `src/features/clients/ClientsListPage.tsx:21-28`'s `initials()` splits a name on spaces and takes the first letter of the first two words with no filtering — "M. Thomas Bernard" → `["M.", "Thomas", "Bernard"]` → takes `["M.", "Thomas"]` → "MT", instead of the expected "TB". No other copy of this function exists elsewhere in the codebase.

**Fix:** Strip known civility/entity prefixes (M., Mme, Mlle, Dr, Me, Société, SCI, SARL, SAS, etc. — the exact list from the cahier) before splitting. Important: the algorithm must take the **first and last** remaining word, not the first two — "Résidence Les Pins" has no civility to strip, so "first two words" gives "RL" (Résidence + Les), which fails the cahier's own acceptance example of "RP." Only first-word + last-word produces TB / HR / RP correctly across all three of the cahier's examples (verified by hand against all three before writing this).

**Test prompt:**
> Create clients named "M. Thomas Bernard", "Mme Hélène Rousseau", and "Résidence Les Pins." Confirm their avatar initials read "TB", "HR", and "RP" respectively — not "MT", "MH", or "RL".

---

## Step 13 — FEC export never separates VAT into its own account (independently found, not in either PDF)

**Confirmed, found while re-checking Step 6's claims — this is a different, more fundamental bug than per-line VAT rates, and affects every invoice export today, not just multi-rate quotes.** `src/features/accounting/AccountingExportPage.tsx:244-274` builds each sales invoice's FEC journal rows as exactly two lines: debit `411000` (Clients) for the full `invoice.amount_ttc`, credit `706000` (Prestations de services) for the same full TTC amount. **No line ever credits a VAT-collected liability account (the standard `445710`-series).** The full VAT amount is posted straight into revenue, not separated out — meaning the exported FEC file overstates taxable revenue by the VAT amount and tracks no VAT-payable liability at all.

The data needed to fix this already exists in the same file: `AccountingExportPage.tsx:489-493` computes `vatCollected` per invoice via `ttc - ttc / (1 + rate / 100)` using `invoice.quote?.vat_rate` — correctly, for the on-screen "TVA collectée" summary tile — but this calculation is never applied when building the actual FEC rows.

**Fix:** For each included invoice, replace the single TTC-to-706000 credit with two lines: credit `706000` for the HT amount, credit `445710` ("TVA collectée") for the VAT amount — reusing the exact same `ttc - ttc / (1 + rate / 100)` formula already in this file. Debit side (`411000`) stays the full TTC amount, unchanged.

**Test prompt:**
> Export a quarter's FEC file containing at least one invoice. Open the file and confirm each sales invoice produces three lines (not two): debit 411000 for the TTC amount, credit 706000 for the HT amount, credit 445710 for the VAT amount — and that 706000 + 445710 sums back to the original TTC. Cross-check the total VAT across all 445710 lines against the "TVA collectée" figure already shown on screen — they should match exactly.

---

## Step 14 — Four more V2-cahier claims, confirmed true, not yet actioned

These come from KOV-CDC-F-002 §3/§4 and were independently re-verified against the code (not previously covered by Steps 1-13):

- **App defaults to dark mode with no way to switch** (§4, "Apparence"): `src/styles/theme.css:142-146` binds the dark palette to bare `:root` (comment: "PRIMARY — default :root state, no attribute needed"); light mode only applies under an explicit `:root[data-theme='light']` attribute that nothing in the app ever sets (`src/main.tsx`, `App.tsx`, `AppShell.tsx` — zero references to `data-theme`/`setAttribute`/a theme `localStorage` key). There is no theme toggle anywhere. The cahier's reference design (demo V3/V5) is light-by-default with dark as an optional setting — the deployed app has neither the default nor the toggle.
- **Home screen shows generic "Voir"/"Dicter" instead of action-specific verbs** (§3): `src/features/home/HomePage.tsx:222-271` — unpaid invoices, planning conflicts, and unanswered quotes all get `actionLabel: 'Voir'`; only the evening report gets `'Dicter'`. No branching exists for Relancer/Appeler/Régler/Réceptionner/Ouvrir, and there's no maintenance-reminder or delivery item type in the list at all.
- **Assistant's suggestions are three hardcoded strings, not computed from real data** (§3): `src/features/agent/AgentPage.tsx:600-616` — `['Rapport de chantier du jour', 'Relancer mes devis en attente', 'Faire le point sur mes impayés']` is a literal inline array, not derived from the user's actual chantiers/devis/livraisons.
- **No financement/commande/facture-acompte shortcuts on the quote itself** (§3): confirmed absent from `IssuedQuoteView.tsx`, `QuoteStepEnvoyer.tsx`, and `QuoteAcceptancePanel.tsx` — zero matches for financ/commande/matériau/acompte/facturer in any of the three files. These actions are currently reachable only via Profil → Financement or the chantier screen, never directly from an issued/accepted quote.

**Why these are listed but not turned into Steps 15-18 with fixes:** the first (theme default) splits into two different-sized pieces that shouldn't be conflated — (a) flipping which palette is bound to bare `:root` is genuinely cheap (a CSS/attribute change, hours not days), but (b) the cahier's own acceptance criterion (KOV-FR-023) requires dark mode to **remain available as an option**, and there is currently no theme-toggle UI anywhere in the app at all (confirmed — grepped `src/features/settings/` and `src/components/` for any dark-mode toggle; the only matches were code *comments* about dark-mode CSS rendering, not an actual control). Building a real toggle (settings UI + persistence + runtime attribute switching) is standalone work on top of the default flip, not part of the "cheap" piece. The other three items are more properly scoped as part of the Phase 2 Accueil/Agent rework the cahier itself describes as a dedicated section (§3's full table has ~5 more rows beyond just these), not isolated one-line bugs — bundling them into ad-hoc fixes here risks half-redoing work that Phase 2 scoping will redo properly anyway. Recommend: fix the default now (cheap), scope the toggle UI as its own small task (not free), defer the other three to Phase 2 scoping alongside the rest of §3/§4.

**Test prompt (theme default only, if this one is actioned):**
> Sign up a brand-new account (no saved preference anywhere) and open the app on a fresh browser profile/incognito window. Confirm it renders in light mode (cream background, white cards, dark text) by default, not dark. If a toggle gets built as part of this work: confirm switching to dark mode works and the preference persists across a reload. If the toggle is explicitly deferred: confirm that decision is written down somewhere visible (e.g. this doc or a follow-up ticket) rather than silently left half-done, since shipping only the default flip without the toggle leaves KOV-FR-023 still not fully met.

**Documentation correction (2026-12-03) — the theme-default flip above is already shipped, this doc just hadn't been updated.** Commit `1ccb6a9` ("Default to light mode per KOV-FR-023") already flipped the bare-`:root` binding; live-confirmed a fresh page renders light by default. No toggle UI exists yet — that remains exactly as correctly deferred above. The other three items (home verbs, agent suggestions, quote shortcuts) are unchanged and still correctly deferred to Phase 2.

---

## Steps 15-17 — Client's 2026-12-04 counter-test: 3 new blocking bugs, post-quote chain

**Source:** `Kov_Contre_test_4_decembre.pdf`, the client's second live test report, testing the chain for the first time past quote acceptance (chantier → invoice → order). Three new items flagged as blocking for sale ("3 nouveaux défauts bloquants"). All fixed, deployed, and live-verified this pass with real end-to-end tests (not just code review) — each produced a real before/after comparison in production data.

### Step 15 — Agent announces "Fait" while nothing happened

**Confirmed:** `src/features/agent/executePlan.ts`'s `update_status` step type had no backing table/target field and was still unconditionally reported as `executed: true` — the agent's plan schema (`agent-plan-generate/index.ts`) never captures *which* record or *what* field to change, so there was no safe way to auto-apply a real status change. A client-level `log_note` step (no chantier/project attached) silently no-opped (nowhere to write without a `project_id`) while still reporting success. Both exactly match the client's report: "Après mon OUI, la facture est restée « Envoyée »... aucune note n'a été ajoutée."

**Fix:** `executePlan.ts` now reports both cases honestly — `executed: false, notSupported: true` — instead of claiming success. `AgentPage.tsx`'s summary message and card now say "Aucune action exécutée" or explicitly call out "N action(s) non prise(s) en charge pour l'instant — à faire manuellement" rather than folding them into the "Fait" count. Building a real, safely-targeted `update_status` (which record, which field, with ownership/value validation) is its own scoped feature, not attempted here — honesty about the current limit was the fix, not a rushed unsafe auto-apply.

**Verified:** `executePlan.test.ts` updated with explicit assertions per step type (2 new/updated tests), all 125 tests pass.

### Step 16 — Invoices have no number, no detail screen, no PDF, false "Envoyée" status

**Confirmed:** `InvoiceCreateModal.tsx` hardcoded `status: 'sent'` on every invoice at creation — false, since no email/SMS provider exists anywhere in this codebase (same gap `executePlan.ts` already documents). `InvoicingPage.tsx` had no detail route at all — clicking an invoice navigated to `/clients/:id`, the client record, never the invoice itself. No `reference` column existed on `invoices`, and `paid_at`/`status`/`document_id` (present in the schema since migration 0006) were never set by any UI.

**Fix:**
- Migration `0019_invoices_reference.sql` — added `reference` (FAC-YYYY-NNNN, same scheme as quotes' DEV-YYYY-NNNN), backfilled for the 12 pre-existing production invoices, `unique(owner_id, reference)`.
- New Edge Function `invoice-issue` — generates a real PDF (business/client/amount/dates/quote cross-reference/late-penalty mention) at creation time, stores it in the existing `documents` bucket (`doc_type: 'invoice_pdf'`, present in the schema since migration 0008, never used until now), links it via `invoices.document_id`.
- `InvoiceCreateModal.tsx` — invoices now start at `status: 'draft'` (the schema's own default), never `'sent'`; calls `invoice-issue` right after insert and surfaces a real error if PDF/reference generation fails, rather than claiming success regardless.
- New `InvoiceDetailPage.tsx` (`/invoices/:invoiceId`) — shows the reference, amount, dates, a real "Télécharger le PDF" (signed Storage URL, same pattern as `IssuedQuoteView.tsx`), and the "Marquer payée" action the client explicitly asked for (date/amount/mode, writes the real `paid_at`/`status` columns, logs a journal entry).
- `InvoicingPage.tsx` — list now navigates to the new detail screen and shows the reference.

**Live-verified end-to-end** (not a code read): issued a real quote → accepted it → created a chantier → created a real invoice through the live UI. Direct DB check shows a real `FAC-2026-0003` reference and non-null `document_id`, `status: 'draft'` (not the old false `'sent'`). Downloaded and read the actual generated PDF — correct reference, dates, amount, quote cross-reference, legal mention. Clicked "Marquer payée," confirmed the detail page updated to "PAYÉE" with a real paid date, confirmed via DB that `paid_at`/`status` were genuinely written.

One caught-and-fixed bug during this verification: an early version of `invoice-issue` tried to re-generate the reference server-side after migration 0019 made the column `NOT NULL`, causing the very first live test to fail with a real `23502` Postgres error ("null value in column reference violates not-null constraint") on the initial insert — caught via a live HTTP-level test (not just code review), fixed by having the reference generated once, client-side, at insert time (mirroring quotes' own `generateReference` exactly), with `invoice-issue` only filling in the PDF/document afterward.

### Step 17 — Orders show fake stock, "Commande transmise" with no supplier

**Confirmed:** `src/features/orders/simulatedStock.ts` is an explicitly-named, deliberately-simulated stock generator (a documented scope decision from an earlier pass — "real supplier integration explicitly out of scope"), but `OrderModal.tsx` showed its output with zero disclosure, and set every new order's status straight to `transmitted_pending` (labeled "Commande transmise" in `OrdersPage.tsx`) with no supplier ever chosen — exactly the client's report: "aucun fournisseur n'est choisi ni connecté." Note: `OrdersPage.tsx` itself (the list screen) was already built correctly — a real `SupplierConnectionModal` writing the real `orders.supplier_name` column, and an honestly-worded "Marquer comme confirmée" action that explicitly says it doesn't contact a real supplier. The gap was narrower than it first looked: only the **creation** step (`OrderModal.tsx`) was missing the gate.

**Fix:** `OrderModal.tsx` now requires picking a supplier (reusing the exact same `SUPPLIERS` list from `SupplierConnectionModal.tsx`, exported rather than duplicated) before an order can be created at all — the submit button stays disabled without one, same gating pattern as the existing delivery-slot requirement. The chosen supplier's name is written to `orders.supplier_name` at insert time, never left null. Added the same honest "Stock et délais simulés à titre indicatif" disclosure `OrdersPage.tsx` already shows, directly above the stock badges in the creation modal, where the client found them undisclosed.

**Live-verified end-to-end:** created a quote with a real supply-type catalog item (a water heater, not a labor-only line, so the order flow actually has something to order), accepted it, created a chantier, opened "Commander." Confirmed the submit button is disabled with no supplier picked. Picked "Point.P," picked a delivery slot, submitted — succeeded, navigated to `/orders`. Direct DB check confirms the new order has `supplier_name: "Point.P"`, compared directly against the earlier, pre-fix order in the same table which still has `supplier_name: null` — a real before/after proof in production data, not just a code read.

---

## Steps 18-20 — Client's 2026-12-04 counter-test: remaining confirmed-real items

Working through the rest of the counter-test's open items. One was already fixed before the report was even written and is stale, not a bug — covered first, below, since it changes what's actually left.

### Already fixed, report is stale: Profil nav shortcuts

The client's report says "Toujours aucun raccourci sur l'accueil ni dans le Profil" for Facturation/Commandes/Impayés/Messages. `git log` shows these were added to `ProfilePage.tsx`'s `MENU_ITEMS` in commit `75691c7`, **2026-12-02** — two days before the 2026-12-04 counter-test. Live-verified directly on `kov-app-delta.vercel.app` with the client's own account (`said.chiki0602@gmail.com` equivalent test account): all four items render correctly in Profil right now. No code change needed — this line in the report is stale (likely a cached build in their test session), not a live defect.

### Step 18 — "Chantiers actifs: 0" and no link back to the chantier

**Confirmed:** `HomePage.tsx`'s "Chantiers actifs" stat tile reused `reportDueProjects` — a list deliberately scoped to `status='in_progress'` for the evening report-dictation card — as a general active-chantier count. A freshly-created chantier starts at `status='planned'` (migration 0005's default), so it was invisible to this count until it later transitioned to `in_progress`, even though it genuinely existed. The tile was also plain text, not a link — "Aucun lien pour retrouver ce chantier depuis l'accueil."

**Fix:** added a separate, correctly-scoped count (`status != 'closed'` — every chantier not yet finished) fetched alongside the existing data, and made the tile a real button navigating to `/planning` (the existing screen that already lists every chantier by date).

**Live-verified:** tile showed "4," a direct DB count of this account's non-closed projects also returned exactly 4 (all `status='planned'`, the exact case that was previously miscounted as 0). Clicking the tile navigated to `/planning`.

### Step 19 — Chantier profitability: TTC/HT ambiguity and confusing wording

**Confirmed:** the underlying math (`calculateProjectProfitability`) was always correct — "Facturé au client" genuinely is the TTC figure (the right number for "what was billed"), and "il te reste X € une fois tout payé" was genuinely `billedTtc - totalCosts`, a real profit figure matching the margin % shown right above it. But neither label said so: "Facturé au client" showed a bare number with no VAT-scope tag, and "il te reste... une fois tout payé" reads as "the client still owes you this" to a reader, not "this is your remaining profit after your own costs" — exactly the client's own confusion ("Les deux chiffres ne sont pas cohérents"), even though they always were.

**Fix:** pure wording, zero calculation change — "Facturé au client" → "Facturé au client (TTC)"; "Il te reste X € une fois tout payé" → "Marge réelle : X € une fois tes coûts réels payés."

**Live-verified:** both new labels render correctly on a real chantier.

### Step 20 — Unpaid invoice counted in client's "chiffre d'affaires cumulé"

**Confirmed:** `ClientDetailPage.tsx`'s CA sum included invoices in `status` `sent`/`paid`/`overdue` — an unpaid (sent or overdue) invoice is still outstanding money, not revenue actually earned, so counting it inflated the figure.

**Fix:** scoped to `status = 'paid'` only.

**Live-verified:** a real account's CA tile showed `252.00 €`; direct DB check of that client's invoices shows exactly two `paid` invoices (21.60 € + 230.40 € = 252.00 €) and correctly excludes a third, `overdue`, 120.00 € invoice that the pre-fix query would have added in.

### Step 21 — Draft quote created too early, left as a numbered 0,00 € ghost

**Confirmed:** `useQuoteEditor.ts`'s `createDraft` genuinely must create a real `quotes` row the instant a client is picked (its own doc comment explains why: `client_id` is `NOT NULL`, and `quote_lines` need a real `quote_id` to attach to as they're added incrementally) — this is a deliberate architectural constraint, not something to redesign in a bug-fix pass. The real, safely-scoped problem is the abandonment case: picking a client then leaving before adding any line left a numbered, 0,00 € quote behind forever.

**Fix:** added `deleteDraftIfEmpty`, wired into the one deliberate, in-app "I'm leaving this quote" signal that already exists — `QuoteStepClient`'s "Retour" action at Step 0. Checks the quote is still `status='draft'` with zero `quote_lines` before deleting; never touches a quote that has any real content, regardless of how many times "Retour" is pressed.

**Live-verified, 2 cases:** picked a client, added nothing, pressed "Retour" twice to leave the editor — direct DB check confirms the draft quote row is genuinely gone. Non-regression case: picked a client, added a real line, pressed "Retour" repeatedly — the quote (now resuming at Step 2 per the existing resume-to-furthest-step logic, so it never even reaches the deletion path) is confirmed still present in the DB with its line intact.

### Step 22 — Agent: "relance mes devis en attente" (no client named)

**Confirmed:** every other agent capability requires a resolved client (used for journal entries, invoice lookups, and `agent_action_plans.client_id`) — `resolveRelevantQuote()` in `agent-intent-extract/index.ts` only resolves once a real `clientId` is already known, by its own design. "Relance mes devis en attente" names no client at all — a genuinely global query this single-client architecture structurally can't answer — so it always fell through to `generatePlan`'s hard `if (!result.matched_client.id)` guard and surfaced "Je n'ai pas pu identifier le client," regardless of how the request was phrased.

**Fix, deliberately read-only, no plan:** when `relance` is detected with no client matched, `agent-intent-extract` now queries every `issued` quote across all of this owner's clients directly and returns it as `pending_quotes_summary`. `AgentPage.tsx` answers from this list immediately — no plan, no OUI/confirm step, since there is nothing being proposed against any one client's record, only information to show. Matches the client's own suggested behavior exactly ("il devrait lister les devis en attente, ou dire qu'il n'y en a pas"). `AgentSurface.tsx`'s response bubble gained `whitespace-pre-line` so the multi-line list actually renders as a list rather than collapsing to one line — safe for every existing message too, since none of them contain a literal newline.

**Live-verified:** "relance mes devis en attente" on a real account returned a real, correctly-formatted list of 20 pending quotes with their references, client names, and amounts — not the old "Je n'ai pas pu identifier le client" error.

**Deliberately NOT touched in this pass** (confirmed real, correctly scoped as larger work, same posture as Step 6):
- Agent's 14-action menu from the V1 mockup (still shows 3 suggestions) — genuinely new Phase 2 feature scope, not a bug, per this doc's own earlier note.
- Quote send by email/SMS — no email/SMS provider exists anywhere in this codebase (confirmed multiple times this engagement); building one is new infrastructure, not a fix.
- Mic/voice input on the quote description field — a new UI capability, not a bug.

---

## Steps 23-26 — Deep audit (2026-12-05): 4 more real bugs, none Phase 2

A dedicated audit pass, deliberately scoped to find genuinely new Phase 1 bugs (not yet-unbuilt features) beyond everything already fixed above. Covered planning, unpaid/dunning, financing, chantier reports, messages, satisfaction, accounting export, price library, team, and data migration. Found 4 real bugs; explicitly confirmed none of them are Phase 2 scope.

### Step 23 — Regression: "Chantiers actifs" tile linked to a page that shows nothing in solo mode

**Confirmed, self-introduced in Step 18 above.** `PlanningPage.tsx` renders a pure `EmptyState` for any account with `team_mode='solo'` — correct for the full team-calendar view, which genuinely isn't useful solo, but it discarded the one thing that IS useful regardless of mode: the chantier list itself (the page's own `projects` query already loads it, just never renders it in the solo branch). Step 18's Home-page fix linked "Chantiers actifs" to `/planning` believing it was "the existing screen that already lists every chantier" — true only in team mode. The real test account used throughout this engagement is solo-mode with 4 real active chantiers, all invisible via that link.

**Fix:** `PlanningPage.tsx`'s solo branch now fetches and renders an actual, unscoped (not week/date-filtered) list of every non-closed chantier, each a real link to `/projects/:id` — same "active" definition Step 18's Home-page count already uses, so the two stay consistent.

**Live-verified:** clicking "Chantiers actifs" (showing 4) now lands on a real list of exactly 4 chantiers; clicking one navigates to its real detail page.

### Step 24 — Dunning letters cite the wrong document number

**Confirmed:** `UnpaidPage.tsx` built its dunning-target `reference` from the invoice's joined `quote.reference` (e.g. `DEV-2026-0007`) instead of the invoice's own `reference` column — which didn't exist when this code was first written, but has existed since migration 0019 (Step 16) and was never wired in here. Every dunning letter therefore cited the quote number, not the invoice being chased.

**Fix:** query and use `invoices.reference` directly; the unused `quotes.reference` join was removed.

**Live-verified:** opened a real overdue invoice's dunning modal — subject and body now read "facture FAC-2026-0001," the invoice's real reference, not its source quote's `DEV-2026-xxxx`.

### Step 25 — Financing simulation always marked "sent to client," nothing is sent

**Confirmed:** `FinancingModal.tsx` inserted every simulation with `sent_to_client: true` unconditionally — no email/SMS call exists anywhere in the function (same established fact as invoices/dunning/agent execution). The button said "Envoyer au client" and `FinancingPage.tsx` showed a permanent "Envoyée au client" badge on every simulation ever created, none of which were ever genuinely sent.

**Fix:** `sent_to_client` now stays at the schema's own default (`false`); button/confirmation copy changed from "Envoyer au client" to "Enregistrer la simulation" / "Enregistre cette simulation pour la montrer au client" — matching what actually happens (a figure the artisan shows or discusses with the client directly).

**Live-verified:** created a real simulation; no "Envoyée au client" badge appears; direct DB check confirms `sent_to_client: false`.

### Step 26 — Chantier report "SMS" always marked sent, no SMS exists

**Confirmed, the clearest instance of this pattern:** `ConfirmSendReportModal.tsx`'s own file header said it "sends a real SMS" and set `sent_to_client: true` + a real `client_sms_sent_at` timestamp unconditionally — no SMS provider call exists anywhere reachable from this file. The UI said "SMS qui sera envoyé" with an "Envoyer" button.

**Fix:** `sent_to_client: true` is still written on confirm — it genuinely and honestly records that the artisan confirmed sharing the report with the client (by reading it aloud, texting it manually, etc.), a real, meaningful distinction from an unconfirmed draft report. But `client_sms_sent_at` is no longer touched (stays null — no real SMS timestamp exists), and every label across `ConfirmSendReportModal.tsx`, `ReportViewModal.tsx`, and `ProjectDetailPage.tsx` changed from "Envoyé(e) au client" to "Partagé avec le client" / "Message à transmettre au client," with the confirmation banner now stating plainly: "Aucun SMS n'est envoyé automatiquement — copie ou lis ce message au client toi-même."

**Live-verified, 2 cases:** created a report without confirming send — stayed unlabeled, DB shows `sent_to_client: false`. Created a second report and confirmed it — now shows "· Partagé avec le client," DB shows `sent_to_client: true, client_sms_sent_at: null` (honest: confirmed, but no fabricated send timestamp).

**Explicitly confirmed not Phase 2:** all 4 are defects in already-existing, already-shipped functionality (a wrong document reference, a false success flag, a page accidentally hiding real data for a real subset of accounts) — none required building new infrastructure like an email/SMS provider.

---

## Deferred / needs a decision, not a code fix

These came up in the client's documents but are either out of scope for a bug-fix pass, or need the client's decision before any code is written:

- **Solo-mode planning being an empty state** (`PlanningPage.tsx:157-174`) — confirmed true, but the CDC explicitly scopes planning to team mode (§CDC-F-001), so this may be working as originally specified, not a bug. Worth confirming with the client whether they now want a personal calendar for solo artisans too (this would be new scope, not a fix).
- **Full V5 navigation rebuild** (Accueil · Chantiers · Argent · Assistant · Plus) — this is Phase 2 scope from the cahier des charges, not a bug fix. Step 4 above does the minimal "make it reachable" fix without committing to the full nav rebuild yet.
- **Agent's 14 actions from the V1 mockup, micro on home/quote screens, envoi du devis by email/SMS, "espace client" link, e-invoicing, supplier reconciliation, team/permissions, etc.** — all genuinely new Phase 2 feature work per the cahier des charges, not bugs. Not included in this bug-fix plan; needs its own scoping/pricing pass once Steps 1-14 are done and confirmed.
- **The rest of the V1-mockup gap analysis** (Part 3 of `Kov_Recette_complete.pdf`, pages 7-9 — 22 UI blocks compared, 10 "partiel," 11 "non vérifié"): named gaps include home-screen shortcuts/"à encaisser ce mois," quote-creation extras (micro, type-de-travaux picker, quick rates), the "Devis — envoi" step (aid estimates, financing, SMS/WhatsApp/email send, sign-now), quote list (open-tracking, relance, "commander mat."), fiche client (call/message/reminder buttons, installed-equipment/warranty tracking, reviews), "Mon entreprise" (logo, legal form, certifications/insurance, IBAN), "Mes tarifs" (hourly rate, margins, travel cost, deposit/payment terms), and starter content for Fiches techniques. None of these are re-verified against the code in this document — they're genuinely new feature/content work per the cahier's own framing ("ne peuvent pas être copiés tels quels"), not bugs, and enumerating all 22 as individual fix steps would turn this bug-fix review into the full Phase 2 scoping exercise. Listed here by category so this Deferred section doesn't understate what Part 3 actually covers; a dedicated scoping pass should itemize and price them before any work starts.

---

## What's explicitly NOT in this plan

- Nothing here has been implemented yet.
- No step has been started.
- This document is for review — reply with which steps to proceed on (all of them, a subset, or a different order) and I'll start.
