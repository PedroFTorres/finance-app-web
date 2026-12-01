begin;

-- Additional restrictive guards preserve ownership, MFA and existing data.
-- Both private beta modules require an active, non-expired VIP subscription,
-- including direct API requests that do not use the application menus.
do $vip_guards$
declare tbl text;
begin
  foreach tbl in array array['investimentos','capitalizacao_titulos','capitalizacao_pagamentos','capitalizacao_recebimentos'] loop
    execute format('create policy %I on public.%I as restrictive for all to authenticated
      using ((select public.arolix_has_investment_access(auth.uid())))
      with check ((select public.arolix_has_investment_access(auth.uid())))',
      tbl || '_private_beta_vip_guard', tbl);
  end loop;
end;
$vip_guards$;

notify pgrst, 'reload schema';
commit;
