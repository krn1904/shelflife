import { redirect } from 'next/navigation';
import { getSession, homePathFor } from '@/lib/auth/session';
import { demoEnabled } from '@/lib/demo/actions';
import { LoginForm } from './login-form';
import { DemoLogins } from './demo-logins';

export default async function LoginPage() {
  const session = await getSession();
  if (session) redirect(homePathFor(session.primaryRole));

  return (
    <>
      <div className="card p-6">
        <h2 className="text-sm font-semibold">Sign in</h2>
        <LoginForm />
      </div>

      {(await demoEnabled()) && <DemoLogins />}
    </>
  );
}
