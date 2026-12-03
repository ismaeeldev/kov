-- Kōv — Migration 0018: backfill correct purchase_price on pre-existing
-- plomberie_chauffage seed rows
--
-- Source: deep live audit (2026-12-03) found that the Step 5 fix
-- (src/features/price-library/seedData.ts, purchase_price corrected from 0
-- to a realistic trade cost) only applies at onboarding time for NEW
-- businesses. Accounts seeded before that fix landed still carry
-- purchase_price=0 on their labor/service items, so the margin bug the
-- client originally reported (e.g. "Marge unitaire 100.0%" on
-- "Main d'oeuvre chauffagiste") is still live on those accounts today,
-- including the exact account the client used in their own Recette test
-- report (said.chiki0602@gmail.com).
--
-- Read-only check against production (2026-12-03) found exactly 4 affected
-- accounts, 5 of the 6 labor/service seed labels still at the old value:
--   Débouchage canalisation                    0.00 -> 35.00  (4 rows)
--   Déplacement / forfait intervention          0.00 -> 15.00  (4 rows)
--   Main d'oeuvre chauffagiste (heure)          0.00 -> 30.00  (4 rows)
--   Main d'oeuvre plombier (heure)              0.00 -> 28.00  (4 rows)
--   Recherche de fuite                          0.00 -> 40.00  (4 rows)
--   Purge/désembouage circuit chauffage already correct (40.00) — untouched
--
-- Deliberately scoped to UPDATE ... WHERE label = <exact seed label> AND
-- purchase_price = 0, matching only the known-broken exact value. This
-- will never touch a row where an artisan has already corrected their own
-- cost (even to a different 0-adjacent value they genuinely intend), and
-- never touches rows from a different trade's seed (none exist yet) or
-- manually-created price_items with a coincidentally matching label but a
-- non-zero price already set.

update public.price_items
set purchase_price = 28, updated_at = now()
where label = 'Main d''oeuvre plombier (heure)' and purchase_price = 0;

update public.price_items
set purchase_price = 30, updated_at = now()
where label = 'Main d''oeuvre chauffagiste (heure)' and purchase_price = 0;

update public.price_items
set purchase_price = 15, updated_at = now()
where label = 'Déplacement / forfait intervention' and purchase_price = 0;

update public.price_items
set purchase_price = 40, updated_at = now()
where label = 'Recherche de fuite' and purchase_price = 0;

update public.price_items
set purchase_price = 35, updated_at = now()
where label = 'Débouchage canalisation' and purchase_price = 0;
