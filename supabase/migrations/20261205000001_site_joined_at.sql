-- Staff see a site's messages only from the day they joined that site.
--
-- Until now the rule lived only in the app (src/lib/messages/data.ts), and it used
-- memberships.created_at, the day someone joined the organisation. Two gaps followed:
--   * a staff member moved to another site (the membership's site_id updated in place)
--     saw the new site's notes back to their organisation join date;
--   * site_messages_select checked only the site, so any staff member could read a
--     site's whole history straight from the API, past the app's filter.
-- This records when a membership joined its current site and enforces the cutoff in RLS.

-- When this membership started at its current site --------------------------------------
alter table public.memberships add column site_joined_at timestamptz;

-- Existing rows: the organisation join date, which is what the app used until now. A move
-- made before this migration can't be recovered, so those people keep today's view.
-- User triggers are off for the backfill so it neither bumps updated_at nor trips the
-- archived-organisation guard (this is a schema change, not a membership edit).
alter table public.memberships disable trigger user;
update public.memberships set site_joined_at = created_at;
alter table public.memberships enable trigger user;

alter table public.memberships alter column site_joined_at set not null;

-- Stamped by the database, never by the caller: on insert it is the row's created_at (so the
-- seed's back-dated memberships keep their history), and on update it moves to now() only
-- when site_id actually changes. Any other update keeps it, so a role change at the same
-- site doesn't hide anything, and nobody can back-date it through the owners' update policy.
-- Covers every path that moves someone: update_organisation_member, an owner editing the
-- row directly, Studio, and scripts.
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
  else
    new.site_joined_at := old.site_joined_at;
  end if;
  return new;
end;
$$;

create trigger memberships_stamp_site_joined_at
  before insert or update on public.memberships
  for each row execute function public.stamp_site_joined_at();

-- When the current user joined `p_site_id` as staff: their membership pinned to it, or (rarely)
-- an organisation-wide staff membership in its organisation. Null for anyone who isn't on
-- staff there, so managers, owners and platform admins get no cutoff.
-- Security definer like the other RLS helpers: it reads memberships from inside a policy,
-- and memberships' own RLS would otherwise be re-entered.
create or replace function public.staff_joined_site_at(p_site_id uuid)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select min(m.site_joined_at)
  from public.memberships m
  join public.sites s on s.id = p_site_id and s.org_id = m.org_id
  where m.user_id = (select auth.uid())
    and m.role = 'staff'
    and (m.site_id = p_site_id or m.site_id is null);
$$;

revoke execute on function public.staff_joined_site_at(uuid) from public, anon;
grant execute on function public.staff_joined_site_at(uuid) to authenticated;

-- Messages: everyone at the site, but staff only from the day they joined it ---------------
-- Managers and owners keep the full history (they wrote it, and Read by N of M needs it).
-- The "Got it" and thread-read policies read site_messages through this policy in their
-- subqueries, so they follow automatically: staff can't acknowledge or open a hidden note.
drop policy site_messages_select on public.site_messages;
create policy site_messages_select on public.site_messages for select to authenticated
  using (
    public.is_platform_admin()
    or (
      site_id in (select public.auth_site_ids())
      and (
        public.can_manage_site(org_id)
        or created_at >= coalesce(public.staff_joined_site_at(site_id), '-infinity'::timestamptz)
      )
    )
  );

-- Replies: a staff member's own thread only under a note they can still see -----------------
-- These policies never looked at the parent message. The foreign key to site_messages is
-- checked without RLS, so hiding a note didn't stop anyone replying under it by its id.
-- The exists() subqueries below go through site_messages_select, which applies the cutoff.
drop policy site_message_replies_select on public.site_message_replies;
create policy site_message_replies_select on public.site_message_replies for select to authenticated
  using (
    (
      staff_id = (select auth.uid())
      and site_id in (select public.auth_site_ids())
      and exists (select 1 from public.site_messages m where m.id = message_id)
    )
    or (public.can_manage_site(org_id) and site_id in (select public.auth_site_ids()))
    or public.is_platform_admin()
  );

drop policy site_message_replies_insert on public.site_message_replies;
create policy site_message_replies_insert on public.site_message_replies for insert to authenticated
  with check (
    author_id = (select auth.uid())
    and site_id in (select public.auth_site_ids())
    and public.is_staff_at_site(staff_id, site_id)
    and (staff_id = (select auth.uid()) or public.can_manage_site(org_id))
    and exists (select 1 from public.site_messages m where m.id = message_id)
  );
