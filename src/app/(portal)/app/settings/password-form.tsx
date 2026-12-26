'use client';

import { useActionState } from 'react';
import { changePassword, type PasswordState } from '@/lib/auth/password-actions';
import { NewPasswordFields } from '@/components/new-password-fields';

export function PasswordForm() {
  const [state, formAction, pending] = useActionState<PasswordState, FormData>(changePassword, { status: 'idle' });

  return (
    <form action={formAction} className="card flex flex-col gap-3 p-4">
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        Current password
        <input name="current_password" type="password" required autoComplete="current-password" className="field" />
      </label>
      <NewPasswordFields />

      {state.status === 'error' && <p role="alert" className="alert alert-critical">{state.message}</p>}
      {state.status === 'done' && <p role="status" className="alert alert-good">Your password is changed.</p>}

      <button type="submit" disabled={pending} className="btn btn-primary self-start">
        {pending ? 'Changing…' : 'Change password'}
      </button>
    </form>
  );
}
