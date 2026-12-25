-- Owners manage their own organisation's memberships through a direct API, but platform admin
-- reaches every organisation, so it is only ever granted through the audited admin RPCs.

drop policy memberships_insert on public.memberships;
create policy memberships_insert on public.memberships for insert to authenticated
  with check (
    public.has_org_role(org_id, array['owner']::public.app_role[])
    and role <> 'platform_admin'
  );

drop policy memberships_update on public.memberships;
create policy memberships_update on public.memberships for update to authenticated
  using (
    public.has_org_role(org_id, array['owner']::public.app_role[])
    and role <> 'platform_admin'
  )
  with check (
    public.has_org_role(org_id, array['owner']::public.app_role[])
    and role <> 'platform_admin'
  );
