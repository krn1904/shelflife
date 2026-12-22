import { firstParam } from '@/lib/search-params';
import { ResetForm } from './reset-form';

/** Where the reset email's link lands: /login/reset?token_hash=… */
export default async function ResetPasswordPage(props: PageProps<'/login/reset'>) {
  const tokenHash = firstParam((await props.searchParams).token_hash) ?? '';

  return (
    <div className="card p-6">
      <h2 className="text-sm font-semibold">Choose a new password</h2>
      <ResetForm tokenHash={tokenHash} />
    </div>
  );
}
