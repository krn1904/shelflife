# ShelfLife

Back-of-house operations for convenience retail. Track what arrives, know what expires, stop
writing off stock nobody noticed.

Built servo-first for the Australian market, generalisable to any small-format retailer.

## The problem

Small-format retail loses money to expiry in a place nobody looks. Short-life stock — milk,
bread, sandwiches — is rotated daily because it arrives constantly and is front-of-mind.
The invisible loss is medium and long-life stock sitting at the back of the store room with a
6–12 month date that no one checks until it is months gone.

## The approach

Every product carries one of three tracking modes, so staff only do work that pays for itself:

| Mode | Applies to | At intake | Surfacing |
|---|---|---|---|
| `rotation` | Milk, bread, sandwiches, bakery | Nothing captured | Daily fixture tick-list |
| `batch` | Drinks, snacks, chilled, grocery | One expiry per line | Half price, then a last-day call (long-life also gets an early check) |
| `none` | Cigarettes, accessories | Quantity only | Never |

Intake is **docket-driven, not scan-driven**. The docket already lists what arrived, so staff
photograph it and the app reads it: the supplier is recognised from the docket (its ABN, or a
name it has printed before) and the line list is the docket's product rows, linked to the
catalogue where that is certain and otherwise taken as printed, as new items to double-check
that become the organisation's own products (other organisations never see them).
Staff check each line against the paper, adjust quantity, and confirm a proposed expiry date — one date per SKU
line, covering every box of that SKU. Docketed and received quantities are kept apart, so a
short delivery is on record. With no docket to read, the list is predicted from that supplier's
recent deliveries instead.

## Status

In development. MVP scope is delivery intake plus the expiry engine. Invoice reconciliation,
temperature/compliance logging and fuel wet-stock reconciliation are designed for but not built.

See [docs/PLAN.md](docs/PLAN.md) for the full build plan, and
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for a developer's map of the codebase.
Platform operations are documented in
[docs/PLATFORM-ADMIN.md](docs/PLATFORM-ADMIN.md), and agreed-but-unscheduled work is in
[docs/BACKLOG.md](docs/BACKLOG.md). The agreed visual redesign and its rollout are in
[docs/DESIGN.md](docs/DESIGN.md).

## Stack

Next.js 16 (App Router) · React 19 · TypeScript strict · Tailwind v4 · Supabase (Postgres, Auth,
Storage, Edge Functions) · Postgres RLS for organisation isolation

## Local development

Requires Node 22 (see `.nvmrc`), the Supabase CLI, and Docker.

Local and hosted Supabase are set up the same way — migrations first, then one seed
command — and the only difference is which project `.env.local` points at:

| Step | Local | Hosted |
|---|---|---|
| Database | `supabase start` (ports 544xx) | `supabase link --project-ref <ref>` |
| Schema | `supabase migration up` | `supabase db push` |
| Data | `npm run db:reset` | `npm run db:reset` |
| `.env.local` | URL and keys printed by `supabase start` | the project's API settings |

Also set `SEED_ADMIN_PASSWORD` in `.env.local` to a password of your own. The seed gives it to the
platform admin login and refuses to run without it.

```bash
nvm use
npm install
supabase start && supabase migration up
npm run db:reset        # wipe and write the full seed world (see "The seed world")
npm run dev
```

The project uses the 544xx port range rather than Supabase's 543xx defaults, so it can run
alongside another local Supabase project. `supabase db reset` applies migrations only; the
SQL seed hook is off so there is exactly one seed, and it behaves the same everywhere.
The expiry engine only runs on its schedule on the hosted project; locally its history in
`job_runs` comes from the seed (the local cron job has no Vault secrets, so if the stack is
up at 03:00 it adds a failed "not called" run).

### Verification

```bash
npm test                # pure logic — barcodes, tracking modes, docket reading, intake rules
npm run test:rls        # cross-organisation isolation must pass before anything ships
npx tsc --noEmit
npm run build
```

`npm test` needs no database. `npm run test:rls` needs a running Supabase and a seeded
database, and is the gate that matters — it is the security claim the product rests on.

GitHub Actions runs all of this on every push, to any branch
([.github/workflows/ci.yml](.github/workflows/ci.yml)): lint, `npm test`, then a throwaway
local Supabase with every migration and the seed world, `npm run test:rls`, the build and
the typecheck. It never touches the hosted project. A PR's checks are the run for its latest
commit.

### The expiry engine

`supabase/functions/expiry-engine` runs nightly at 03:00 Australia/Melbourne. It deletes
every open `expiry_actions` row and regenerates them from the current batches — a full
recompute over a few thousand rows takes milliseconds and is always correct, so there is
no incremental diffing to get wrong. It also creates the day's rotation checks. Both writes
lock each organisation and skip any that have been archived since the job's snapshot.

Reminders follow each batch's **shelf life on arrival** (expiry date minus the day it came
in), fixed once so long-life stock keeps its long-life reminders to the end:

| Group (defaults) | Reminders |
|---|---|
| Short-life, up to 21 days | Half price 2 days before → last day |
| Medium-life, up to 90 days | Half price 7 days before → last day |
| Long-life, longer | Early check 30 days before → half price 7 days before → last day |

Each site can change these under **Site → Reminder settings**; a site that never does uses
the defaults. Staff answer each card in one tap — *Reduced price* or *Gone*, then on the last
day *Pulled out* or *Sold* — and a batch moves on to its next reminder instead of repeating.
*Pulled out* records the leftover as expired waste automatically, valued at the site's unit
cost or, failing that, the price read off the docket.

The **expiry board** shows the same cards as columns (Last day, Half price, Check, On half
price, Coming up) and takes the same answers. Staff open it from Today; managers under
**Site → Expiry board**.

The function is a thin wrapper. Every rule it applies lives in `src/lib/expiry/engine.ts`
as plain TypeScript covered by `npm test`, so the logic is testable even though the
function itself only runs under Deno.

```bash
supabase functions deploy expiry-engine
supabase secrets set CRON_SECRET=...      # required; the function 403s without it
```

The schedule lives in the database, as a `pg_cron` job added by a migration
(`20261006120000_expiry_engine_schedule.sql`). pg_cron only knows UTC and Melbourne moves
between UTC+10 and UTC+11, so the job fires at 16:00 and 17:00 UTC and calls the engine
only when it is 03:00 in Melbourne — exactly once a night, including when the clocks change.
It reads the project URL and the cron secret from Supabase Vault, so set them once per
project in the SQL editor (the same value as `CRON_SECRET` above):

```sql
select vault.create_secret('https://<ref>.supabase.co', 'project_url');
select vault.create_secret('<CRON_SECRET>', 'cron_secret');
```

Until both exist the job records a failed run in `job_runs` each night instead of calling
the engine. Locally the job exists too but has no secrets, so it only ever logs that.

Trigger it by hand to watch it work:

```bash
curl -X POST "$SUPABASE_URL/functions/v1/expiry-engine" -H "x-cron-secret: $CRON_SECRET"
```

Every run writes a row to `job_runs`, successful or not — a cron that has silently
stopped firing is the failure mode that costs the most, because nothing looks broken
until the stock is already gone. The platform-admin portal says so in as many words
when the engine has not reported in for 36 hours.

### In-app reminders

Reminders live inside the account, not on the device: there are no push notifications,
service-worker push or VAPID keys. When a **staff member or manager** opens ShelfLife and
something at their site is due today, they see:

- a banner on their home screen (**Shift** for staff, **Site** for managers) leading with
  the costliest thing: red for last-day lines, amber for half price, grey for checks and
  fixtures. **Open** goes to Today (staff) or the Expiry board (managers);
- a pop-up the first time they open the app that day, until they tap **Open** or
  **Later**. It is remembered per account on each device, so on a shared store tablet one
  person's *Later* does not hide it from the next;
- for staff, a count on the **Today** tab (bottom tabs on a phone, header on a tablet),
  which drops as cards are answered.

Owners and platform admins don't get shift reminders. A day with nothing due shows
nothing — a daily "all clear" is how people learn to ignore it.

Nothing reaches anyone while the app is closed. Coming back to an open ShelfLife after a
minute or more away (switching back to the tab, waking a tablet, resuming the phone app)
re-reads the counts. A tablet whose screen stays on and visible all day is never "away", so
it shows the counts from the last time someone tapped through it.

### Messages from the manager

A manager (or the owner, for any of their sites) writes a short note to everyone on staff at a
site under **Site → Message staff** — up to 500 characters, e.g. *"Fridge 3 is being serviced
at 2pm, move the milk to fridge 1."* Each staff member sees it at the top of every page until
they tap **Got it**; after that it moves to **Messages** (linked from the Shift screen). The
manager's list shows each message with *Read by 2 of 3* and who hasn't read it yet, and can
delete one (it disappears for anyone who hadn't read it).

Staff see only messages sent **since they joined the site**, so someone starting a year in
doesn't have a year of old notes to tap through. On the manager's list they don't count towards
earlier messages either; a message sent before anyone now on staff joined says so. Someone
transferred back to a site they worked at before can be given its earlier messages, already read.

Each staff member can reply under a note. That thread is private to them and the people who
run the site: other staff never see it, and a manager answers in that same thread. If the staff
member has left the site, or came back without its earlier messages, the thread shows as closed
to the manager instead of taking a reply they would never see. A reply
shows as new until the person opens Messages. Like the reminders it lives in the account,
so it follows a person to whichever device they sign in on, and nothing is pushed — a message
appears the next time staff open a page or come back to the app.

### Offline

Answers on the Today list are sent straight away, or kept in an IndexedDB outbox when
there is no signal and replayed in order when the connection returns. Every queued write
carries a client-generated id the server treats as an idempotency key, because a request
that timed out may or may not have been applied: the only safe design is to retry it and
make retrying harmless. A persistent strip shows what is still on the device, and says
why when something cannot be sent rather than dropping it.

Intake is deliberately **not** queued. It is a multi-step flow whose draft lives on the
server, and pretending otherwise would be a bigger promise than this outbox can keep.

### Reading dockets

**Receive a delivery** offers two readers. The free one runs Tesseract in the browser and needs
nothing set up. AWS Textract reads printed tables column by column and is billed per photo (one
`AnalyzeDocument` call per docket on the intake screen). Textract needs an IAM key allowed to call it:

```bash
TEXTRACT_ACCESS_KEY_ID=...
TEXTRACT_SECRET_ACCESS_KEY=...
TEXTRACT_REGION=ap-southeast-2   # default
```

Without them the Textract option shows as not set up and the free reader is used. The
`TEXTRACT_*` names come first because Vercel reserves `AWS_*` for its own identity.

### The demo organisation

The demo organisation is part of the seed world written by `npm run db:reset` (3 sites,
~300 products, 8 months of history). Set `NEXT_PUBLIC_DEMO_MODE=true` on the
public deployment to enable the one-click staff, manager and owner logins (the demo platform admin has no
button; it can reach every organisation, so its login is handed out privately) and the **jump 7 days**
button, which moves the demo organisation's dates so a visitor can watch the expiry engine fire
without waiting a week. The engine is never told it is a demo — only the data moves —
and `demo_jump_days()` refuses outright on any org not flagged `is_demo`.

Leave `NEXT_PUBLIC_DEMO_MODE` unset anywhere real.

### Organisation administration

An **organisation** is an owner's whole business, and its **sites** are the stations they run.
Name it after the business, not the brand. An owner with a Metro in Geelong and a United in
Leverton has one organisation, such as "Dana's Stations", with "Metro Geelong" and "United
Leverton" as its sites, and manages both with one login. The sites share suppliers, the
organisation's own products and the **Group** page's totals. Staff and managers work at one site.

The platform-admin portal creates each organisation with its first site and owner account.
Archiving an organisation preserves its users and operational history while blocking member
access and pausing expiry processing and notifications. Platform admins can continue to inspect
and restore it. The UI never permanently deletes an organisation.

A person belongs to one organisation at a time, owners included. When the platform admin adds someone who is
already in another one, a pop-up offers to transfer them.

From then on the organisation runs its own people under **Site → People** (owners also reach it
from **Group → People**): an **owner** adds or removes staff and managers at any of their sites,
and a **manager** adds or removes staff at their own site. The same people can **transfer**
someone to another site in the organisation, straight away. If a staff member worked there before, a
tick box asks whether to share that site's earlier messages; left unticked, it is a fresh start.
Adding someone creates their login
and shows a temporary password once, to hand over. Removing someone takes away their access but
keeps the login, so their past work stays attributed and they can be added back. Nobody makes
an owner or platform admin this way, nobody transfers or removes themselves, and a login that already
belongs to another organisation can't be added; those stay with the platform admin.

### Passwords

Anyone signed in can change their own password under **Shift → Settings**; it asks for the current
one first. The shared demo logins can't. **Forgot your password?** on the sign-in page emails a
reset link, which needs three things set once per project in the Supabase dashboard, under
Authentication:

1. **Custom SMTP.** Supabase's built-in sender only delivers to your own Supabase team.
2. **Site URL** set to the app's address.
3. The **Reset password** email template's link changed to
   `{{ .SiteURL }}/login/reset?token_hash={{ .TokenHash }}`.

Until then no email arrives, and a platform admin can still reset someone's password.

## Deploying

Vercel for the app, Supabase for everything else, both on free tiers.

The app's server functions run in Tokyo (`hnd1`, set in [vercel.json](vercel.json)), the same
region as the hosted database (`ap-northeast-1`). A page waits on several database calls one
after another, so they need to be next door: from Vercel's default US East region each one
crossed the Pacific and a page took seconds. If the database ever moves, move this with it.

```bash
supabase link --project-ref <ref>
supabase db push                     # migrations
supabase functions deploy expiry-engine
supabase secrets set CRON_SECRET=...
```

`supabase/config.toml` points the function at the shared `supabase/functions/deno.json`
import map and turns off JWT checks (the cron sends `x-cron-secret` instead), so a plain
`supabase functions deploy expiry-engine` works. Without that section the deploy fails with
*Relative import path "@supabase/supabase-js" not prefixed with / or ./ or ../*.

When a branch adds a migration, run `supabase db push` before testing its Vercel preview: the
preview runs the new code against the hosted database, and pages fail until it has the migration.

Vercel needs `NEXT_PUBLIC_SUPABASE_URL`, the anon/publishable key, the service/secret
key, and the `TEXTRACT_*` keys if docket reading should offer
AWS Textract. Supabase renamed its keys in 2025 and both
naming schemes are accepted — `NEXT_PUBLIC_SUPABASE_ANON_KEY` or
`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` or
`SUPABASE_SECRET_KEY` — so use whichever pair your project's API settings show. The nightly
schedule comes with the migrations; it only needs the two Vault secrets described under
[The expiry engine](#the-expiry-engine).

After deploying, regenerate the database types against the live schema:

```bash
supabase gen types typescript --linked > src/lib/supabase/database.types.ts
```

## The seed world

```bash
npm run db:reset                 # wipe everything, then write the seed world
npm run db:reset -- --dry-run    # print what would be written, touch nothing
```

One command puts the database back into a known, complete state. It **deletes every
organisation, auth user, catalogue product, job run, audit entry and docket photo** —
including anything created through the UI or by `npm run test:rls` — then writes the
world defined in [scripts/seed-world.ts](scripts/seed-world.ts). Run it whenever the data
has drifted or gone stale. It refuses to run against a database that is behind on
migrations; apply them first with `supabase db push`.

Every date is relative to the day you run it (Melbourne time), so a fresh reset always has
stock overdue, expiring today, this week and next month, today's fixture list half ticked,
and a delivery still being counted in. The PRNG is seeded, so the same day produces the
same data. `npm test` checks the world's invariants without a database.

| Organisation | State | What it shows |
|---|---|---|
| BP Melbourne North (Demo) (`bp-melbourne-north-demo`) | active, `is_demo` | 3 sites, 8 months of deliveries, stock and waste; expired write-offs build up, then fall sharply once the site starts acting on the list (~3 months ago) |
| Metro Petroleum (`metro-petroleum`) | active | 3 sites, 6 months of history, the RLS suite's org A, role change and password-reset audit trail |
| United Petroleum (`united-petroleum`) | active | 1 site, 3 months, a smaller range; archived and restored once (audit trail); the RLS suite's org B |
| Liberty Oil (`liberty-oil`) | **archived** 18 days ago | Archived list and Restore; its members are locked out |
| Ampol Eastern (`ampol-eastern`) | active, new | Onboarded 2 days ago: every empty state, a removable site |

Across them: every reminder card (stock already on half price, long-life checks answered),
the demo's Coburg site with its own reminder settings, every waste reason (including a supplier recall), short deliveries
(`qty_received` < `qty_docketed`), site tracking-mode overrides, ranged-off lines, an
inactive supplier, a supplier with no history yet (the manual-entry intake path),
products added by staff scans, suppliers with ABNs (all but Local Bakehouse, the no-ABN case), done/dismissed action history, three weeks of rotation
checks, and three weeks of `expiry-engine` runs including one failure.

| Email | Password | Role | Sees |
|---|---|---|---|
| `staff@demo.shelflife.app` | `shelflife-demo` | staff | Demo · Brunswick |
| `manager@demo.shelflife.app` | `shelflife-demo` | manager | Demo · Brunswick |
| `owner@demo.shelflife.app` | `shelflife-demo` | owner | all three demo sites |
| `admin@demo.shelflife.app` | your `SEED_ADMIN_PASSWORD` | platform admin | every organisation |
| `coburg.manager@demo.shelflife.app`, `coburg.staff@…`, `preston.staff@…` | `shelflife-demo` | manager / staff | their demo site |
| `owner@metro-petroleum.test` | `shelflife-dev-password` | owner | all three Metro Petroleum sites |
| `manager@metro-petroleum.test` / `staff@metro-petroleum.test` | `shelflife-dev-password` | manager / staff | Metro Petroleum · Brunswick |
| `coburg.manager@metro-petroleum.test` / `preston.staff@metro-petroleum.test` | `shelflife-dev-password` | manager / staff | their Metro Petroleum site |
| `owner@united-petroleum.test` / `staff@united-petroleum.test` | `shelflife-dev-password` | owner / staff | St Kilda (separate organisation) |
| `owner@liberty-oil.test` / `manager@liberty-oil.test` | `shelflife-dev-password` | owner / manager | nothing — organisation archived |
| `owner@ampol-eastern.test` | `shelflife-dev-password` | owner | Ringwood (empty) |
