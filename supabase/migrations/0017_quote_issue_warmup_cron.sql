-- Kōv — Migration 0017: scheduled keep-warm ping for quote-issue
-- Source: client-reported ~12s latency on quote issuance (2026-11-27),
-- investigated 2026-12-03. Live server-side phase timing (logged inside the
-- function, readable via `supabase logs --remote --service functions`)
-- showed no single dominant bottleneck once warm (~2s total across all
-- phases) — but every post-redeploy "first call" in testing landed at
-- 9.3-11.9s, almost exactly matching the original complaint. A real artisan
-- issuing quotes sporadically through a working day almost always hits a
-- cold function; this migration pings it every 5 minutes (quote volume
-- doesn't justify finer than that) to keep it warm.
--
-- Deliberately does NOT disable the function's gateway-level JWT
-- verification (considered and rejected — quote-issue is a live,
-- authenticated, revenue-related endpoint, and weakening its auth posture
-- needs a human decision, not an automated one, even though the function's
-- OWN internal auth checks would have stayed unchanged either way). Instead
-- the ping's Authorization header is the project's PUBLIC anon key
-- (identical to what every browser already sends and ships in the client
-- bundle — not a secret, safe to inline in a migration file) — this
-- satisfies the gateway's "is this a validly-signed JWT for this project"
-- check without granting or needing any elevated access. The actual
-- authorization for the ping ACTION is x-cron-secret below (same secret
-- already used by migration 0013's agent-plan-expiry-sweep job), checked by
-- quote-issue/index.ts's own code before it ever looks at Authorization —
-- the anon-keyed request never reaches a user-data code path at all.
--
-- The ping itself does no database work and touches no user data — it only
-- exercises the same module instantiation (imports, especially pdf-lib)
-- that dominates cold start.

create extension if not exists pg_cron with schema extensions;
create extension if not exists pg_net with schema extensions;

select cron.unschedule('quote-issue-warmup')
where exists (select 1 from cron.job where jobname = 'quote-issue-warmup');

select cron.schedule(
  'quote-issue-warmup',
  '*/5 * * * *', -- every 5 minutes
  $$
  select net.http_post(
    url := 'https://tgcxsfgzybdqzjlmmrkk.supabase.co/functions/v1/quote-issue',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRnY3hzZmd6eWJkcXpqbG1tcmtrIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODg3NTM4NTMsImV4cCI6MjEwNDMyOTg1M30.SlDxUi_WKvncfLBqn_Cruc4jFTg_376ea7LElx-kNaw',
      'x-cron-secret', coalesce(
        (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret'),
        '' -- Vault secret not set would be a real gap, but it already must be
           -- set for migration 0013's job to work at all — reusing, not
           -- introducing, that dependency. Fails closed (401) either way.
      )
    ),
    body := '{}'::jsonb
  ) as request_id;
  $$
);
