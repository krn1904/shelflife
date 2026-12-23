'use client';

import { useActionState, useState } from 'react';
import { transferSiteMember, type TransferState } from '@/lib/people/actions';
import { canShareHistory } from '@/lib/people/rules';
import type { SitePerson } from '@/lib/people/data';
import { ShareHistoryField } from '@/components/share-history-field';

/** Move someone to another site: a button that opens the choice of site under their name. */
export function TransferForm({ person, sites }: { person: SitePerson; sites: { id: string; name: string }[] }) {
  const [open, setOpen] = useState(false);
  const [siteId, setSiteId] = useState('');
  const [state, formAction, pending] = useActionState<TransferState, FormData>(transferSiteMember, { status: 'idle' });
  const newSite = sites.find((s) => s.id === siteId);

  if (!open) {
    return (
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(true)}>
        Transfer
      </button>
    );
  }

  return (
    <form action={formAction} className="order-last flex basis-full flex-wrap items-end gap-3 rounded-xl bg-surface-2 p-3">
      <input type="hidden" name="membership_id" value={person.membershipId} />
      <label className="space-y-1">
        <span className="block text-xs text-muted">Transfer {person.name} to</span>
        <select
          name="site_id"
          required
          value={siteId}
          onChange={(e) => setSiteId(e.target.value)}
          className="field w-auto"
        >
          <option value="">Choose a site…</option>
          {sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </label>
      {/* Keyed by site, so a tick for one site doesn't carry over to another. */}
      {newSite && canShareHistory(person.role, person.pastSiteIds, newSite.id) && (
        <ShareHistoryField key={newSite.id} siteName={newSite.name} />
      )}
      <div className="flex gap-2">
        <button type="submit" disabled={pending} className="btn btn-primary btn-sm">
          {pending ? 'Transferring…' : 'Transfer now'}
        </button>
        <button type="button" disabled={pending} className="btn btn-ghost btn-sm" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
      {state.status === 'error' && <p role="alert" className="alert alert-critical basis-full">{state.message}</p>}
    </form>
  );
}
