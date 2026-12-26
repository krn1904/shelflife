'use client';

import Link from 'next/link';
import { useActionState } from 'react';
import { requestPasswordReset, type PasswordState } from '@/lib/auth/password-actions';

export function ForgotForm() {
  const [state, formAction, pending] = useActionState<PasswordState, FormData>(requestPasswordReset, { status: 'idle' });

  return (
    <form action={formAction} className="mt-4 flex flex-col gap-3">
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        Email
        <input name="email" type="email" required autoComplete="email" className="field" />
      </label>

      {state.status === 'error' && <p role="alert" className="alert alert-critical">{state.message}</p>}
      {state.status === 'done' && (
        <p role="status" className="alert alert-good">
          If that email has an account, a reset link is on its way. If nothing arrives, ask your
          manager to have it reset for you.
        </p>
      )}

      <button type="submit" disabled={pending} className="btn btn-primary mt-1">
        {pending ? 'Sending…' : 'Email me a link'}
      </button>
      <Link href="/login" className="text-center text-sm text-muted hover:text-ink">Back to sign in</Link>
    </form>
  );
}
