-- Owners and managers move their own people between sites, and choose whether someone going
-- back to a site they worked at before sees its earlier messages again.

-- Which sites each person has worked at ---------------------------------------------------
-- memberships only knows today's site, so arrivals are recorded here. Recorded on arrival
-- rather than on leaving, so deleting a person or a site has nothing to write.
create table public.site_work_history (
  user_id uuid not null references auth.users(id) on delete cascade,
  site_id uuid not null references public.sites(id) on delete cascade,
  first_joined_at timestamptz not null default now(),
  primary key (user_id, site_id)
);

create index site_work_history_site_idx on public.site_work_history (site_id);

-- No policies: only the server and the functions below read it.
alter table public.site_work_history enable row level security;

create or replace function public.record_site_work_history()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.site_id is not null then
    insert into public.site_work_history (user_id, site_id, first_joined_at)
    values (new.user_id, new.site_id, new.site_joined_at)
    on conflict do nothing;
  end if;
  return null;
end;
$$;

create trigger memberships_record_site_work_history
  after insert or update on public.memberships
  for each row execute function public.record_site_work_history();

-- Past sites, from what was kept: today's memberships, moves made on the admin screen, and
-- the messages someone acknowledged or replied to as staff.
insert into public.site_work_history (user_id, site_id, first_joined_at)
select user_id, site_id, min(joined_at)
from (
  select user_id, site_id, site_joined_at as joined_at
  from public.memberships
  where site_id is not null
  union all
  select m.user_id, a.site_id, a.created_at
  from public.audit_log a
  join public.memberships m on m.id = a.subject_id
  where a.subject_type = 'membership' and a.site_id is not null
  union all
  select r.user_id, sm.site_id, r.read_at
  from public.site_message_reads r
  join public.site_messages sm on sm.id = r.message_id
  union all
  select staff_id, site_id, created_at
  from public.site_message_replies
) known
group by user_id, site_id;

-- The choice made at transfer ----------------------------------------------------------------
alter table public.memberships add column history_shared boolean not null default false;

-- A new site is a fresh start until someone chooses to share its history.
create or replace function public.stamp_site_joined_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.site_joined_at := new.created_at;
  elsif new.site_id is distinct from old.site_id then
    new.site_joined_at := now();
    new.history_shared := false;
  else
    new.site_joined_at := old.site_joined_at;
  end if;
  return new;
end;
$$;

-- What a staff member can see ----------------------------------------------------------------
-- The earliest message this person sees at this site: from the day they joined it, or all of
-- them when its history was shared. Null for anyone not on staff there. Takes the person, so
-- the replies policy can ask it about whoever a manager is answering.
create or replace function public.staff_sees_site_from(p_user_id uuid, p_site_id uuid)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select min(case when m.history_shared then '-infinity'::timestamptz else m.site_joined_at end)
  from public.memberships m
  join public.sites s on s.id = p_site_id and s.org_id = m.org_id
  where m.user_id = p_user_id
    and m.role = 'staff'
    and (m.site_id = p_site_id or m.site_id is null);
$$;

revoke execute on function public.staff_sees_site_from(uuid, uuid) from public, anon;
grant execute on function public.staff_sees_site_from(uuid, uuid) to authenticated;

drop policy site_messages_select on public.site_messages;
create policy site_messages_select on public.site_messages for select to authenticated
  using (
    public.is_platform_admin()
    or (
      site_id in (select public.auth_site_ids())
      and (
        public.can_manage_site(org_id)
        or created_at >= public.staff_sees_site_from((select auth.uid()), site_id)
      )
    )
  );

drop function public.staff_joined_site_at(uuid);

-- Nobody writes in a thread its staff member can't open, the manager included.
drop policy site_message_replies_insert on public.site_message_replies;
create policy site_message_replies_insert on public.site_message_replies for insert to authenticated
  with check (
    author_id = (select auth.uid())
    and site_id in (select public.auth_site_ids())
    and public.is_staff_at_site(staff_id, site_id)
    and (staff_id = (select auth.uid()) or public.can_manage_site(org_id))
    and exists (
      select 1 from public.site_messages m
      where m.id = message_id
        and m.created_at >= public.staff_sees_site_from(staff_id, m.site_id)
    )
  );

-- Moving someone -----------------------------------------------------------------------------
-- Same people as remove_site_member(): owners move staff and managers, a manager moves staff
-- from their own site. Any site in the organisation, straight away.
create or replace function public.transfer_site_member(
  p_membership_id uuid,
  p_site_id uuid,
  p_share_history boolean
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_membership public.memberships%rowtype;
  v_status public.org_status;
begin
  select * into v_membership from public.memberships where id = p_membership_id;
  if not found then
    raise exception 'membership not found' using errcode = 'no_data_found';
  end if;

  -- Lock the organisation first, like the other membership functions, so they can't deadlock.
  select status into v_status from public.orgs where id = v_membership.org_id for update;
  select * into v_membership from public.memberships where id = p_membership_id for update;
  if not found then
    raise exception 'membership not found' using errcode = 'no_data_found';
  end if;
  if v_status is distinct from 'active'::public.org_status then
    raise exception 'organisation is archived or missing' using errcode = 'check_violation';
  end if;

  if v_membership.user_id = (select auth.uid()) then
    raise exception 'you cannot transfer yourself' using errcode = 'insufficient_privilege';
  end if;
  if v_membership.site_id is null
     or not public.can_manage_site_role(v_membership.site_id, v_membership.role) then
    raise exception 'not permitted to transfer that person' using errcode = 'insufficient_privilege';
  end if;

  if not exists (
    select 1 from public.sites where id = p_site_id and org_id = v_membership.org_id
  ) then
    raise exception 'site is outside the organisation' using errcode = 'check_violation';
  end if;
  if p_site_id = v_membership.site_id then
    raise exception 'they already work at that site' using errcode = 'check_violation';
  end if;
  if p_share_history and not exists (
    select 1 from public.site_work_history
    where user_id = v_membership.user_id and site_id = p_site_id
  ) then
    raise exception 'they have no history at that site' using errcode = 'check_violation';
  end if;

  update public.memberships set site_id = p_site_id where id = v_membership.id;
  -- A second update, because changing the site always resets the choice.
  if p_share_history then
    update public.memberships set history_shared = true where id = v_membership.id;
  end if;

  insert into public.audit_log (actor_id, action, org_id, site_id, subject_type, subject_id, detail)
  values ((select auth.uid()), 'member.transferred', v_membership.org_id, p_site_id,
          'membership', v_membership.id,
          jsonb_build_object('role', v_membership.role, 'from_site_id', v_membership.site_id,
                             'history_shared', p_share_history));

  return v_membership.org_id;
end;
$$;

revoke execute on function public.transfer_site_member(uuid, uuid, boolean) from public, anon;
grant execute on function public.transfer_site_member(uuid, uuid, boolean) to authenticated;
