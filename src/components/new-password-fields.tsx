import { MIN_PASSWORD_LENGTH } from '@/lib/auth/password';

/** The "new password, twice" pair, read back by `readNewPassword`. */
export function NewPasswordFields() {
  return (
    <>
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        New password
        <input
          name="new_password" type="password" required minLength={MIN_PASSWORD_LENGTH} autoComplete="new-password"
          className="field"
        />
      </label>
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        New password again
        <input
          name="confirm_password" type="password" required minLength={MIN_PASSWORD_LENGTH} autoComplete="new-password"
          className="field"
        />
      </label>
    </>
  );
}
