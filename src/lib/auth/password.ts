export const MIN_PASSWORD_LENGTH = 8;

export type NewPassword = { ok: true; password: string } | { ok: false; message: string };

/** The new password a form posted, typed twice because nobody can see what they typed. */
export function readNewPassword(formData: FormData): NewPassword {
  const password = String(formData.get('new_password') ?? '');
  if (password.length < MIN_PASSWORD_LENGTH) {
    return { ok: false, message: `Use at least ${MIN_PASSWORD_LENGTH} characters.` };
  }
  if (password !== String(formData.get('confirm_password') ?? '')) {
    return { ok: false, message: 'The two new passwords do not match.' };
  }
  return { ok: true, password };
}
