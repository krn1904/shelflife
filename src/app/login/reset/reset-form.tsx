'use client';

import Link from 'next/link';
import { useActionState } from 'react';
import { resetPassword, type PasswordState } from '@/lib/auth/password-actions';
import { NewPasswordFields } from '@/components/new-password-fields';

export function ResetForm({ tokenHash }: { tokenHash: string }) {
  const [state, formAction, pending] = useActionState<PasswordState, FormData>(resetPassword, { status: 'idle' });

  return (
    <form action={formAction} className="mt-4 flex flex-col gap-3">
      <input type="hidden" name="token_hash" value={tokenHash} />
      <NewPasswordFields />

      {state.status === 'error' && <p role="alert" className="alert alert-critical">{state.message}</p>}

      <button type="submit" disabled={pending} className="btn btn-primary mt-1">
        {pending ? 'Saving…' : 'Save and sign in'}
      </button>
      <Link href="/login/forgot" className="text-center text-sm text-muted hover:text-ink">Ask for a new link</Link>
    </form>
  );
}
