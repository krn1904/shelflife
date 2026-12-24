# Platform administration

This document is the source of truth for ShelfLife's platform-admin workflows. In the UI, an
**organisation** is a customer company or retail group. The database calls it an `org`; “tenant”
is reserved for technical multi-tenant architecture discussions.

## Access and context

- Role: `platform_admin`
- Portal: `/admin`
- Scope: all organisations
- Header identity: `ShelfLife Platform`
- Times: every time on `/admin` (job history, archive dates, audit entries, the Refresh stamp)
  is on Melbourne's clock, the one the nightly engine runs on (`platformTime()` in
  `src/lib/admin/time.ts`). The nightly run shows as about 03:00.

A platform admin still has an organisation membership because `memberships.org_id` is required,
but that row is only an authorization anchor. It does not limit platform access to that
organisation.

## Creating an organisation

“New organisation” provisions the minimum usable account in one flow:

1. Organisation name and unique slug
2. First site, where it is, and optional address. "Where it is" is a required pick of state or
   territory (e.g. Victoria, Western Australia). It sets the site's timezone, and with it the
   site's calendar: "today", "expires in N days" and the nightly reminders. There is no default,
   because a wrong zone puts every date the site sees a day out. The same pick is required when
   adding a site later.
3. Initial owner name and email

If the email is new, ShelfLife creates a confirmed Auth account and displays its generated password
once. If the email already exists, ShelfLife links the existing account without changing its
password. Creation succeeds only after the organisation, first site and owner membership exist;
those rows and their audit entry are one database transaction. Failed onboarding attempts remove
only a newly created, otherwise-unused Auth account.

The owner signs in through `/login` and is routed to `/owner`.

## Managing people

Day-to-day staff changes don't need the platform admin. On `/manage/people` an owner adds or
removes staff and managers at any site in their organisation, and a manager adds or removes
staff at their own site, through `add_site_member()` / `remove_site_member()` (migration
`20261005000003`, audited as `member.added` / `member.removed`). The same people can transfer
someone to another site in the organisation (`transfer_site_member()`, audited as
`member.transferred`). Those functions never add an owner or platform admin, never remove an organisation-wide membership or the caller's own, and
refuse a login that already belongs to another organisation. Everything else below stays here.

From `/admin/organisations/[orgId]`, a platform admin can:

- Add or link a person (when the login already belongs to another organisation, a pop-up asks
  first; see below)
- Assign `staff`, `manager`, `owner` or `platform_admin`
- Pin staff and managers to one site
- Change roles, or transfer someone by changing their site (with the same choice about earlier
  messages when a staff member goes back to a site)
- Remove an organisation membership without deleting the Auth account
- Reset a member's password

An account can hold one membership per organisation, so staff and managers work at one site.
Moving someone means changing their site, not adding them again: adding a person who is already
in the organisation is rejected with a message that says so. Uniqueness is by account, not name,
so people who share a name are unaffected. An owner or manager's account may belong to several
organisations. Staff work at one at a time, because the app shows them only one: a trigger on
`memberships` refuses a second active organisation for anyone who is staff in either.

Adding an email that already belongs to another organisation changes nothing until the platform
admin picks one of these in a pop-up:

- **Add to both organisations**: they keep their access there and get the new membership here.
  Not offered when they are staff there or being added as staff here.
- **Transfer from that organisation**: `transfer_organisation_member()` (migration
  `20261205000003`) removes that membership and adds the new one in one transaction. They start
  fresh here. Each organisation's audit log records only its own side, as a removal or an addition.
- **Cancel**: nothing changes.

Someone in several other organisations can be transferred out of one at a time. An archived
organisation is listed without a transfer button, because its memberships are read-only.

A password reset requires confirmation, invalidates the current password and displays the new
generated password once. The password itself is never written to the audit log. The current
implementation does not force expiry or a first-login password change, so it must be shared
securely.

## Archiving and restoring

Routine removal is **archive**, never hard deletion.

Archiving:

- Preserves sites, memberships, deliveries, stock, waste and audit history
- Blocks organisation members from application data and shared catalogue access
- Pauses expiry-engine processing (and members lose the in-app reminders with their access)
- Leaves the organisation visible to platform admins

Restoring reverses those access and processing restrictions. Hard deletion has no application
policy or UI and remains break-glass database maintenance only.

## Auditing and safety

Platform-admin views and mutations write `platform_admin.*` events, except a transfer, which writes
`member.transferred` whoever makes it. The database audit function
accepts those events only from a platform admin, validates the organisation and site relationship,
and does not accept arbitrary authenticated callers.

Archived organisations are read-only in the admin UI except for Restore. Service-role server
actions independently re-authorize every call because the service key bypasses RLS. Archive and
restore run through database RPCs that update lifecycle state and write the audit event in one
transaction. Database triggers serialize site and membership changes against archival.
Site and membership removal use locked, audited RPCs so normal deletes cannot race an archive;
cascade deletion remains available for explicit break-glass maintenance.
Site creation and membership creation/role changes use the same transactional RPC pattern, so
platform admins cannot bypass audit through direct PostgREST writes. Organisation owners keep
direct insert/update (and membership delete) policies for their own organisation; those paths
cannot be used by a platform admin.
Expiry-engine rebuilds and rotation-check upserts lock each organisation and skip rows whose
organisation is no longer active, so an archive that commits after the job's snapshot cannot
still insert work. Owners keep organisation-
scoped insert/update policies for sites and memberships; those policies use `has_org_role(...,
owner)` rather than `can_manage_org`, so they do not reopen a direct platform-admin write path.

## Implementation map

- Dashboard and onboarding: `src/app/(portal)/admin/page.tsx`,
  `src/app/(portal)/admin/organisation-admin.tsx`
- Organisation management: `src/app/(portal)/admin/organisations/[orgId]/`
- Server actions: `src/lib/admin/actions.ts`
- Session/header context: `src/lib/auth/session.ts`, `src/components/portal-shell.tsx`
- Lifecycle and access migrations:
  - `supabase/migrations/20260920000001_org_lifecycle.sql`
  - `supabase/migrations/20260920000002_archived_account_guard.sql`
  - `supabase/migrations/20260920000003_archived_identity_audit.sql`
  - `supabase/migrations/20260920000004_lifecycle_review_hardening.sql`
  - `supabase/migrations/20260920000005_review_followup.sql`
  - `supabase/migrations/20260920000006_audited_admin_writes.sql`
  - `supabase/migrations/20260920000007_atomic_organisation_provisioning.sql`
  - `supabase/migrations/20260920000008_review_scope_and_job_guards.sql`
- Background-job lifecycle filters: `supabase/functions/expiry-engine/index.ts` (pages all
  active data rather than relying on PostgREST's 1,000-row default response limit). It writes
  actions and rotation checks through RPCs that lock each organisation and skip archived rows.
- Owners retain direct insert/update policies for sites and memberships in their own
  organisation. Platform-admin child writes still go through the audited RPCs.
- RLS verification: `scripts/test-rls.ts`
