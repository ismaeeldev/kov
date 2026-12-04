-- Kōv — Migration 0019: invoice reference numbers
--
-- Source: client counter-test (2026-12-04) — "La facture n'est pas une vraie
-- facture. Pas de numéro visible, pas d'écran de détail, pas de PDF." The
-- invoices table (migration 0006) already had status/paid_at/document_id
-- columns ready for a real invoice — this is the missing piece: a unique,
-- human-readable reference, generated the same way quotes.reference already
-- is (src/features/quotes/useQuoteEditor.ts's generateReference), so an
-- invoice can be identified, printed on its PDF, and never collide per
-- owner per year.

alter table public.invoices
  add column reference text;

-- Backfill existing invoices (created before this column existed) with a
-- real, unique reference so none are left null — ordered by created_at so
-- earlier invoices get earlier numbers, matching how quotes.reference is
-- assigned in creation order.
do $$
declare
  inv record;
  seq int;
  yr int;
begin
  for inv in
    select id, owner_id, extract(year from created_at)::int as yr
    from public.invoices
    where reference is null
    order by owner_id, created_at
  loop
    select count(*) + 1 into seq
    from public.invoices
    where owner_id = inv.owner_id
      and reference is not null
      and reference like 'FAC-' || inv.yr || '-%';

    update public.invoices
    set reference = 'FAC-' || inv.yr || '-' || lpad(seq::text, 4, '0')
    where id = inv.id;
  end loop;
end $$;

alter table public.invoices
  alter column reference set not null;

alter table public.invoices
  add constraint invoices_owner_reference_unique unique (owner_id, reference);
