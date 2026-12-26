import { requireSession } from '@/lib/auth/session';
import { currentTheme } from '@/lib/theme/server';
import { ThemePicker } from '@/components/theme-picker';
import { PageHeader, SectionTitle } from '@/components/ui';
import { DEMO_ORG_SLUG } from '@/lib/demo/config';
import { PasswordForm } from './password-form';

export default async function SettingsPage() {
  const session = await requireSession();
  const theme = await currentTheme();
  const isDemo = session.memberships.some((m) => m.orgSlug === DEMO_ORG_SLUG);

  return (
    <div className="max-w-xl space-y-8">
      <PageHeader title="Settings" subtitle={session.fullName ?? session.email} />

      <section>
        <SectionTitle>Appearance</SectionTitle>
        <div className="card space-y-3 p-4">
          <p className="text-sm text-muted">
            System follows this device’s light or dark setting. The choice is kept on this
            device only.
          </p>
          <ThemePicker initial={theme} />
        </div>
      </section>

      {!isDemo && (
        <section>
          <SectionTitle>Password</SectionTitle>
          <PasswordForm />
        </section>
      )}
    </div>
  );
}
