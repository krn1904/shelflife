-- One membership per person per organisation: staff and managers work at one site, and moving
-- someone changes their site_id. can_manage_site() checks the role across the organisation,
-- which is only right while nobody holds two.

-- Which site someone keeps isn't ours to guess, so stop and let it be settled by hand.
do $$
begin
  if exists (
    select 1
    from public.memberships
    group by user_id, org_id
    having count(*) > 1
  ) then
    raise exception 'some people have more than one membership in an organisation; leave each with one before migrating';
  end if;
end;
$$;

alter table public.memberships
  drop constraint memberships_user_id_org_id_site_id_key;

alter table public.memberships
  add constraint memberships_user_id_org_id_key unique (user_id, org_id);
