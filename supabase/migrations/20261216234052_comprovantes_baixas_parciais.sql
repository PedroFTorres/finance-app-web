-- Each partial payment owns its receipts, even after the original entry is settled.
-- Reuse the existing ownership, MFA and private storage policies.
alter table public.movimentacoes
  add column comprovantes jsonb not null default '[]'::jsonb,
  add constraint movimentacoes_comprovantes_array
    check (jsonb_typeof(comprovantes) = 'array');
