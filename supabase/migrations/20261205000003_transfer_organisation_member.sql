-- One membership per person: everyone belongs to one organisation, and staff and managers to one
-- site in it. Going to another organisation is a transfer. This fails, changing nothing, while
-- anyone still has two memberships; which one they keep is settled by hand first.
alter table public.memberships
  drop constraint memberships_user_id_org_id_key;

alter table public.memberships
  add constraint memberships_user_id_key unique (user_id);

-- The platform admin moves someone here from another organisation. Leaving and joining happen
-- together or not at all, so a failed add never leaves them in neither.
--
-- The two functions do their own checks and audit. Each organisation's log shows only its own
-- half, because owners read their log and shouldn't learn where someone went or came from.
create or replace function public.transfer_organisation_member(
  p_membership_id uuid,
  p_org_id uuid,
  p_site_id uuid,
  p_role public.app_role,
  p_email text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
begin
  if not public.is_platform_admin() then
    raise exception 'platform admin required' using errcode = 'insufficient_privilege';
  end if;

  select user_id into v_user_id from public.memberships where id = p_membership_id;

  -- Null when they left that organisation in the meantime.
  if public.remove_organisation_member(p_membership_id) is null then
    raise exception 'membership not found' using errcode = 'no_data_found';
  end if;

  return public.add_organisation_member(p_org_id, v_user_id, p_site_id, p_role, p_email);
end;
$$;

revoke execute on function public.transfer_organisation_member(uuid, uuid, uuid, public.app_role, text) from public, anon;
grant execute on function public.transfer_organisation_member(uuid, uuid, uuid, public.app_role, text) to authenticated;
