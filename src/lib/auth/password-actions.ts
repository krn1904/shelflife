'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import { DEMO_ORG_SLUG } from '@/lib/demo/config';
import { getSession, homePathFor, requireSession } from './session';
import { readNewPassword } from './password';

export type PasswordState = { status: 'idle' } | { status: 'error'; message: string } | { status: 'done' };

/** Changes the signed-in person's own password. */
export async function changePassword(_prev: PasswordState, formData: FormData): Promise<PasswordState> {
  const session = await requireSession();
  // The demo logins are shared: one visitor changing a password would lock out the rest.
  if (session.memberships.some((m) => m.orgSlug === DEMO_ORG_SLUG)) {
    return { status: 'error', message: 'The demo accounts keep their password.' };
  }

  const next = readNewPassword(formData);
  if (!next.ok) return { status: 'error', message: next.message };

  // Shop tablets are shared and stay signed in, so an open session is not proof of who is asking.
  const supabase = await createClient();
  const { error: currentError } = await supabase.auth.signInWithPassword({
    email: session.email,
    password: String(formData.get('current_password') ?? ''),
  });
  if (currentError) return { status: 'error', message: 'Your current password is not right.' };

  const { error } = await supabase.auth.updateUser({ password: next.password });
  if (error) return { status: 'error', message: error.message };
  return { status: 'done' };
}

/** Emails a reset link. The answer is always the same, so it never confirms which emails exist. */
export async function requestPasswordReset(_prev: PasswordState, formData: FormData): Promise<PasswordState> {
  const email = String(formData.get('email') ?? '').trim();
  if (!email) return { status: 'error', message: 'Enter your email.' };

  const supabase = await createClient();
  const { error } = await supabase.auth.resetPasswordForEmail(email);
  if (error) console.error(`password reset email not sent: ${error.code ?? error.message}`);
  return { status: 'done' };
}

/**
 * Sets a new password from an emailed link. The link's token is spent here, not when the page
 * opens, because mail scanners open links before people do.
 */
export async function resetPassword(_prev: PasswordState, formData: FormData): Promise<PasswordState> {
  const next = readNewPassword(formData);
  if (!next.ok) return { status: 'error', message: next.message };

  const supabase = await createClient();
  const { error: linkError } = await supabase.auth.verifyOtp({
    type: 'recovery',
    token_hash: String(formData.get('token_hash') ?? ''),
  });
  if (linkError) return { status: 'error', message: 'That link has expired or was already used. Ask for a new one.' };

  const { error } = await supabase.auth.updateUser({ password: next.password });
  if (error) {
    await supabase.auth.signOut();
    return { status: 'error', message: `${error.message} Ask for a new link and try again.` };
  }

  const session = await getSession();
  revalidatePath('/', 'layout');
  redirect(session ? homePathFor(session.primaryRole) : '/login');
}
