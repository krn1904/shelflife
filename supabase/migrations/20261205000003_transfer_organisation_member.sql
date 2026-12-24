-- Staff work at one organisation at a time: the app shows them only one and has no way to switch.
-- On the table, so it holds for every way of adding someone or changing their role. An archived
-- organisation doesn't count, because nobody can work there.
create or replace function public.keep_staff_in_one_organisation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.role = old.role then
    return new;
  end if;

  if exists (
    select 1
    from public.memberships m
    join public.orgs o on o.id = m.org_id
    where m.user_id = new.user_id
      and m.org_id <> new.org_id
      and o.status = 'active'
      and 'staff'::public.app_role in (m.role, new.role)
  ) then
    raise exception 'staff cannot be in two organisations' using errcode = 'exclusion_violation';
  end if;
  return new;
end;
$$;

create trigger memberships_keep_staff_in_one_organisation
  before insert or update on public.memberships
  for each row execute function public.keep_staff_in_one_organisation();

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
