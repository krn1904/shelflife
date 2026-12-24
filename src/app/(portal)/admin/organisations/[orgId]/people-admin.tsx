'use client';

import { useActionState, useEffect, useRef, useState } from 'react';
import {
  addPerson,
  resetMemberPassword,
  updateMemberRole,
  removeMember,
  type PasswordResetState,
  type PersonFormState,
} from '@/lib/admin/actions';
import type { AppRole } from '@/lib/supabase/types';
import { canShareHistory } from '@/lib/people/rules';
import { ShareHistoryField } from '@/components/share-history-field';
import { SubmitButton } from '@/components/submit-button';

const ROLE_LABEL: Record<AppRole, string> = {
  platform_admin: 'Platform admin',
  owner: 'Owner',
  manager: 'Manager',
  staff: 'Staff',
};

// Roles that occupy one site; the rest are org-wide and ignore the site choice.
const SITE_ROLES: AppRole[] = ['staff', 'manager'];
const ROLES: AppRole[] = ['staff', 'manager', 'owner', 'platform_admin'];

export type SiteOption = { id: string; name: string };

export type Person = {
  membershipId: string;
  fullName: string;
  email: string;
  role: AppRole;
  siteId: string | null;
  pastSiteIds: string[];
};

export function PeopleAdmin({
  orgId,
  people,
  sites,
}: {
  orgId: string;
  people: Person[];
  sites: SiteOption[];
}) {
  const siteName = (id: string | null) => sites.find((s) => s.id === id)?.name ?? '—';

  return (
    <div className="space-y-4">
      <ul className="card divide-y divide-line overflow-hidden">
        {people.map((p) => (
          <li key={p.membershipId} className="px-4 py-3">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="font-medium">{p.fullName || 'Unnamed'}</span>
              <span className="text-xs text-faint">{p.email}</span>
              <span className="badge badge-brand ml-auto">
                {ROLE_LABEL[p.role]}
                {SITE_ROLES.includes(p.role) && ` · ${siteName(p.siteId)}`}
              </span>
            </div>
            <RoleEditor person={p} sites={sites} />
          </li>
        ))}
        {people.length === 0 && (
          <li className="px-4 py-6 text-center text-sm text-muted">
            No one has access to this organisation yet. Add the first person below.
          </li>
        )}
      </ul>

      <AddPerson orgId={orgId} sites={sites} />
    </div>
  );
}

function RoleEditor({ person, sites }: { person: Person; sites: SiteOption[] }) {
  const [role, setRole] = useState<AppRole>(person.role);
  const [siteId, setSiteId] = useState(person.siteId ?? '');
  const needsSite = SITE_ROLES.includes(role);
  const newSite = sites.find((s) => s.id === siteId && s.id !== person.siteId);
  // A transfer keeps the role; a role change starts fresh.
  const askHistory = newSite && role === person.role && canShareHistory(role, person.pastSiteIds, newSite.id);

  return (
    <div className="mt-2.5 flex flex-wrap items-end gap-2">
      <form action={updateMemberRole} className="flex flex-wrap items-end gap-2">
        <input type="hidden" name="membership_id" value={person.membershipId} />
        <label className="text-xs text-muted">
          Role
          <select
            name="role"
            value={role}
            onChange={(e) => setRole(e.target.value as AppRole)}
            className="field mt-1 block sm:w-40"
          >
            {ROLES.map((r) => (
              <option key={r} value={r}>{ROLE_LABEL[r]}</option>
            ))}
          </select>
        </label>
        <label className="text-xs text-muted">
          Site
          <select
            name="site_id"
            value={siteId}
            onChange={(e) => setSiteId(e.target.value)}
            disabled={!needsSite}
            className="field mt-1 block sm:w-48"
          >
            <option value="">{needsSite ? 'Choose a site…' : 'All sites'}</option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
        </label>
        {askHistory && <ShareHistoryField key={newSite.id} siteName={newSite.name} />}
        <SubmitButton className="btn btn-outline" pendingLabel="Updating…">Update</SubmitButton>
      </form>

      <form
        action={removeMember}
        onSubmit={(e) => {
          if (!confirm(`Remove ${person.fullName || person.email} from this organisation?`)) e.preventDefault();
        }}
      >
        <input type="hidden" name="membership_id" value={person.membershipId} />
        <SubmitButton className="btn btn-danger" pendingLabel="Removing…">Remove</SubmitButton>
      </form>
      <ResetPasswordForm person={person} />
    </div>
  );
}

function ResetPasswordForm({ person }: { person: Person }) {
  const [state, formAction, pending] = useActionState<PasswordResetState, FormData>(
    resetMemberPassword,
    { status: 'idle' },
  );

  return (
    <div className="basis-full">
      <form
        action={formAction}
        onSubmit={(event) => {
          if (!confirm(`Reset the password for ${person.fullName || person.email}? Their current password will stop working.`)) {
            event.preventDefault();
          }
        }}
      >
        <input type="hidden" name="membership_id" value={person.membershipId} />
        <button type="submit" disabled={pending} className="btn btn-outline">
          {pending ? 'Resetting…' : 'Reset password'}
        </button>
      </form>

      {state.status === 'error' && (
        <p className="mt-2 alert alert-critical">
          {state.message}
        </p>
      )}
      {state.status === 'reset' && (
        <p className="mt-2 alert alert-good">
          New temporary password for <strong>{state.email}</strong> (shown once):{' '}
          <code className="rounded bg-surface px-1 font-mono text-ink">{state.tempPassword}</code>
          {state.auditWarning && (
            <span className="mt-1 block text-critical">
              The password changed, but the audit entry failed. Contact support.
            </span>
          )}
        </p>
      )}
    </div>
  );
}

type AddPersonAction = {
  state: PersonFormState;
  formAction: (formData: FormData) => void;
  pending: boolean;
};

function AddPerson({ orgId, sites }: { orgId: string; sites: SiteOption[] }) {
  const [state, formAction, pending] = useActionState<PersonFormState, FormData>(addPerson, {
    status: 'idle',
  });

  return (
    <>
      <AddPersonForm orgId={orgId} sites={sites} state={state} formAction={formAction} pending={pending} />
      {state.status === 'choose' && (
        <OtherOrganisationDialog state={state} formAction={formAction} pending={pending} />
      )}
    </>
  );
}

function AddPersonForm({
  orgId,
  sites,
  state,
  formAction,
  pending,
}: AddPersonAction & { orgId: string; sites: SiteOption[] }) {
  const [role, setRole] = useState<AppRole>('staff');
  const needsSite = SITE_ROLES.includes(role);

  return (
    <form action={formAction} className="rounded-xl border border-line bg-surface-2 p-4">
      <h3 className="text-sm font-semibold">Add a person</h3>
      <p className="mt-1 text-xs text-muted">
        Creates a login if the email is new, or links an existing account to this organisation.
        If they already belong to another organisation, you choose what happens there.
      </p>
      <input type="hidden" name="org_id" value={orgId} />

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="full_name" className="block text-sm font-medium">Name</label>
          <input id="full_name" name="full_name" required className="field mt-1" />
        </div>
        <div>
          <label htmlFor="email" className="block text-sm font-medium">Email</label>
          <input id="email" name="email" type="email" required className="field mt-1" />
        </div>
        <div>
          <label htmlFor="role" className="block text-sm font-medium">Role</label>
          <select
            id="role"
            name="role"
            value={role}
            onChange={(e) => setRole(e.target.value as AppRole)}
            className="field mt-1"
          >
            {ROLES.map((r) => (
              <option key={r} value={r}>{ROLE_LABEL[r]}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="site_id" className="block text-sm font-medium">Site</label>
          <select id="site_id" name="site_id" disabled={!needsSite} className="field mt-1">
            <option value="">{needsSite ? 'Choose a site…' : 'All sites (org-wide role)'}</option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
        </div>
      </div>

      {state.status === 'error' && (
        <p className="mt-3 alert alert-critical">
          {state.message}
        </p>
      )}
      {state.status === 'created' && (
        <p className="mt-3 alert alert-good">
          Added <strong>{state.email}</strong>. Temporary password (shown once):{' '}
          <code className="rounded bg-surface px-1 font-mono text-ink">{state.tempPassword}</code> — share it
          and have them reset it.
        </p>
      )}
      {state.status === 'linked' && (
        <p className="mt-3 alert alert-good">
          Linked existing account <strong>{state.email}</strong> to this organisation. Their password is unchanged.
        </p>
      )}
      {state.status === 'transferred' && (
        <p className="mt-3 alert alert-good">
          Transferred <strong>{state.email}</strong> here from {state.fromOrg}. Their password is unchanged.
        </p>
      )}

      <button type="submit" disabled={pending} className="btn btn-primary mt-4">
        {pending ? 'Adding…' : 'Add person'}
      </button>
    </form>
  );
}

function OtherOrganisationDialog({
  state,
  formAction,
  pending,
}: AddPersonAction & { state: { status: 'choose' } }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { person, elsewhere, canAddToBoth } = state;

  // Each answer from the server is a new state, so asking again reopens a cancelled dialog.
  useEffect(() => dialog.current?.showModal(), [state]);

  return (
    <dialog
      ref={dialog}
      aria-labelledby="other-organisation-title"
      className="card m-auto w-[calc(100%-2rem)] max-w-md p-5 text-ink backdrop:bg-black/50"
    >
      <h3 id="other-organisation-title" className="font-semibold">Already in another organisation</h3>
      <p className="mt-2 text-sm"><strong>{person.email}</strong> belongs to:</p>
      <ul className="mt-1 list-disc pl-5 text-sm">
        {elsewhere.map((m) => (
          <li key={m.membershipId}>
            {m.orgName} · {ROLE_LABEL[m.role]}{m.archived && ' (archived, so they can’t be transferred)'}
          </li>
        ))}
      </ul>
      <p className="mt-3 text-sm text-muted">
        {canAddToBoth
          ? 'Add them here and keep their access there, or transfer them: they lose access there and start fresh here.'
          : 'Staff can’t work in two organisations at once. If you transfer them, they lose access there and start fresh here.'}
      </p>

      <form action={formAction} className="mt-4 flex flex-col gap-2">
        <input type="hidden" name="org_id" value={person.org_id} />
        <input type="hidden" name="email" value={person.email} />
        <input type="hidden" name="full_name" value={person.full_name} />
        <input type="hidden" name="role" value={person.role} />
        <input type="hidden" name="site_id" value={person.site_id ?? ''} />
        {canAddToBoth && (
          <button type="submit" name="choice" value="both" disabled={pending} className="btn btn-primary">
            {elsewhere.length === 1 ? 'Add to both organisations' : 'Add here and keep the others'}
          </button>
        )}
        {elsewhere.filter((m) => !m.archived).map((m) => (
          <button
            key={m.membershipId}
            type="submit"
            name="choice"
            value={m.membershipId}
            disabled={pending}
            className="btn btn-outline"
          >
            Transfer from {m.orgName}
          </button>
        ))}
        <button type="button" disabled={pending} onClick={() => dialog.current?.close()} className="btn btn-ghost">
          Cancel
        </button>
      </form>
    </dialog>
  );
}
