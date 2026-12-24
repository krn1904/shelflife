'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { requireRole } from '@/lib/auth/session';
import type { AppRole } from '@/lib/supabase/types';
import { SITE_TIMEZONE_VALUES } from '@/lib/sites/timezones';

// Roles that live at one site. Owners and platform admins are org-wide, so their
// membership carries a null site_id, which auth_site_ids() expands to every site.
const SITE_ROLES: AppRole[] = ['staff', 'manager'];

const role = z.enum(['platform_admin', 'owner', 'manager', 'staff']);

function firstIssue(error: z.ZodError): string {
  return error.issues[0]?.message ?? 'That did not look right.';
}

function blank(value: FormDataEntryValue | null): string | null {
  const text = String(value ?? '').trim();
  return text === '' ? null : text;
}

/** A readable one-time password shown once at creation, meant to be reset on first sign-in. */
function tempPassword(): string {
  return `sl-${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
}

/**
 * The whole surface runs under the service key, which bypasses RLS — so this gate and
 * the referential checks below ARE the access boundary, not a convenience on top of one.
 * Every action re-authorises here and re-resolves posted ids against the database.
 */
async function requireAdmin() {
  const session = await requireRole('platform_admin');
  return { session, admin: createAdminClient(), user: await createClient() };
}

function revalidateOrganisation(orgId: string) {
  revalidatePath('/admin');
  revalidatePath(`/admin/organisations/${orgId}`);
}

async function isActiveOrganisation(
  admin: ReturnType<typeof createAdminClient>,
  orgId: string,
): Promise<boolean> {
  const { data } = await admin
    .from('orgs')
    .select('id')
    .eq('id', orgId)
    .eq('status', 'active')
    .maybeSingle();
  return Boolean(data);
}

// ── Organisations ────────────────────────────────────────────────────────

export type OrganisationFormState =
  | { status: 'idle' }
  | { status: 'error'; message: string }
  | {
      status: 'created';
      orgId: string;
      email: string;
      tempPassword: string | null;
      linkedExisting: boolean;
    };

const NewOrganisation = z.object({
  name: z.string().trim().min(2, { message: 'Give the organisation a name.' }).max(120),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .min(2, { message: 'Give the organisation a short slug.' })
    .max(60)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, {
      message: 'Use lowercase letters, numbers and single hyphens only.',
    }),
  site_name: z.string().trim().min(2, { message: 'Give the first site a name.' }).max(120),
  timezone: z.enum(SITE_TIMEZONE_VALUES, { message: 'Choose where the site is.' }),
  address: z.union([z.null(), z.string().max(200)]),
  owner_name: z.string().trim().min(2, { message: 'Enter the owner’s name.' }).max(120),
  owner_email: z.string().trim().toLowerCase().email({ message: 'Enter a valid owner email.' }),
});

export async function createOrganisation(
  _prev: OrganisationFormState,
  formData: FormData,
): Promise<OrganisationFormState> {
  const { admin, user } = await requireAdmin();
  const parsed = NewOrganisation.safeParse({
    name: String(formData.get('name') ?? ''),
    slug: String(formData.get('slug') ?? ''),
    site_name: String(formData.get('site_name') ?? ''),
    timezone: formData.get('timezone'),
    address: blank(formData.get('address')),
    owner_name: String(formData.get('owner_name') ?? ''),
    owner_email: String(formData.get('owner_email') ?? ''),
  });
  if (!parsed.success) return { status: 'error', message: firstIssue(parsed.error) };

  const input = parsed.data;
  const { data: existingOrg } = await admin
    .from('orgs')
    .select('id')
    .eq('slug', input.slug)
    .maybeSingle();
  if (existingOrg) return { status: 'error', message: 'That organisation slug is already in use.' };

  let userId = await findUserByEmail(admin, input.owner_email);
  let createdUser = false;
  const password = tempPassword();

  if (!userId) {
    const created = await admin.auth.admin.createUser({
      email: input.owner_email,
      password,
      email_confirm: true,
      user_metadata: { full_name: input.owner_name },
    });
    userId = created.data.user?.id ?? null;
    if (created.error || !userId) {
      return {
        status: 'error',
        message: `Could not create the owner account: ${created.error?.message ?? 'unknown error'}`,
      };
    }
    createdUser = true;
  }

  const { data: provisioned, error: provisionError } = await user.rpc('provision_organisation', {
    p_name: input.name,
    p_slug: input.slug,
    p_site_name: input.site_name,
    p_site_timezone: input.timezone,
    p_site_address: input.address,
    p_owner_user_id: userId,
    p_owner_email: input.owner_email,
  });
  if (provisionError || !provisioned || Array.isArray(provisioned) || typeof provisioned !== 'object') {
    const cleanup = createdUser ? await admin.auth.admin.deleteUser(userId) : null;
    return {
      status: 'error',
      message: `${provisionError?.code === '23505'
        ? 'That organisation slug is already in use.'
        : provisionError?.code === '23P01'
        ? 'That person is on staff at another organisation, so they can’t own this one too.'
        : `Could not create the organisation (${provisionError?.code ?? 'unknown'}).`
      }${cleanup?.error ? ` The unused owner account also needs manual cleanup: ${cleanup.error.message}` : ''}`,
    };
  }

  const orgId = 'org_id' in provisioned && typeof provisioned.org_id === 'string'
    ? provisioned.org_id
    : null;
  if (!orgId) return { status: 'error', message: 'Organisation creation returned an invalid result.' };

  revalidateOrganisation(orgId);
  return {
    status: 'created',
    orgId,
    email: input.owner_email,
    tempPassword: createdUser ? password : null,
    linkedExisting: !createdUser,
  };
}

export type OrganisationLifecycleState =
  | { status: 'idle' }
  | { status: 'error'; message: string }
  | { status: 'archived' }
  | { status: 'restored' };

const OrganisationLifecycle = z.object({
  org_id: z.string().uuid(),
  confirm_slug: z.string().trim(),
});

export async function archiveOrganisation(
  _prev: OrganisationLifecycleState,
  formData: FormData,
): Promise<OrganisationLifecycleState> {
  const { user } = await requireAdmin();
  const parsed = OrganisationLifecycle.safeParse({
    org_id: String(formData.get('org_id') ?? ''),
    confirm_slug: String(formData.get('confirm_slug') ?? ''),
  });
  if (!parsed.success) return { status: 'error', message: 'The confirmation was not valid.' };

  const { error } = await user.rpc('archive_organisation', {
    p_org_id: parsed.data.org_id,
    p_confirm_slug: parsed.data.confirm_slug,
  });
  if (error) {
    return {
      status: 'error',
      message: error.message.includes('slug did not match')
        ? 'The organisation slug did not match exactly.'
        : `Could not archive the organisation (${error.code ?? 'unknown'}).`,
    };
  }

  revalidateOrganisation(parsed.data.org_id);
  return { status: 'archived' };
}

export async function restoreOrganisation(
  _prev: OrganisationLifecycleState,
  formData: FormData,
): Promise<OrganisationLifecycleState> {
  const { user } = await requireAdmin();
  const orgId = z.string().uuid().safeParse(String(formData.get('org_id') ?? ''));
  if (!orgId.success) return { status: 'error', message: 'The organisation was not valid.' };

  const { error } = await user.rpc('restore_organisation', {
    p_org_id: orgId.data,
  });
  if (error) return { status: 'error', message: `Could not restore the organisation (${error.code ?? 'unknown'}).` };

  revalidateOrganisation(orgId.data);
  return { status: 'restored' };
}

// ── Sites ────────────────────────────────────────────────────────────────

export type SiteFormState =
  | { status: 'idle' }
  | { status: 'error'; message: string }
  | { status: 'created'; siteId: string };

const NewSite = z.object({
  org_id: z.string().uuid(),
  name: z.string().trim().min(2, { message: 'Give the site a name.' }).max(120),
  timezone: z.enum(SITE_TIMEZONE_VALUES, { message: 'Choose where the site is.' }),
  address: z.union([z.null(), z.string().max(200)]),
});

export async function createSite(_prev: SiteFormState, formData: FormData): Promise<SiteFormState> {
  const { user } = await requireAdmin();

  const parsed = NewSite.safeParse({
    org_id: String(formData.get('org_id') ?? ''),
    name: String(formData.get('name') ?? ''),
    timezone: formData.get('timezone'),
    address: blank(formData.get('address')),
  });
  if (!parsed.success) return { status: 'error', message: firstIssue(parsed.error) };

  const { data: siteId, error } = await user.rpc('create_organisation_site', {
    p_org_id: parsed.data.org_id,
    p_name: parsed.data.name,
    p_timezone: parsed.data.timezone,
    p_address: parsed.data.address,
  });
  if (error || !siteId) return { status: 'error', message: `Could not create the site (${error?.code ?? 'unknown'}).` };

  revalidateOrganisation(parsed.data.org_id);
  return { status: 'created', siteId };
}

/**
 * A site is only removable while it has no history. Deleting one with deliveries, batches
 * or waste events would cascade every one of those rows away — the exact records the
 * product exists to keep — so this refuses and names what stands in the way instead.
 */
export async function removeSite(formData: FormData): Promise<void> {
  const { user } = await requireAdmin();

  const siteId = z.string().uuid().safeParse(String(formData.get('site_id') ?? ''));
  if (!siteId.success) return;

  const { data: orgId, error } = await user.rpc('remove_empty_site', {
    p_site_id: siteId.data,
  });
  if (error) return;
  if (orgId) revalidateOrganisation(orgId);
}

// ── People ───────────────────────────────────────────────────────────────

export type PersonFormState =
  | { status: 'idle' }
  | { status: 'error'; message: string }
  | { status: 'created'; email: string; tempPassword: string }
  | { status: 'linked'; email: string }
  | { status: 'transferred'; email: string; fromOrg: string }
  | { status: 'choose'; person: z.infer<typeof NewPerson>; elsewhere: OtherMembership[]; canAddToBoth: boolean };

export type OtherMembership = {
  membershipId: string;
  orgName: string;
  role: AppRole;
  archived: boolean;
};

const NewPerson = z.object({
  org_id: z.string().uuid(),
  email: z.string().trim().toLowerCase().email({ message: 'Enter a valid email address.' }),
  full_name: z.string().trim().min(2, { message: 'Enter their name.' }).max(120),
  role,
  site_id: z.union([z.null(), z.string().uuid()]),
});

// The answer to the pop-up: 'both', or the id of the membership to transfer from.
const Choice = z.union([z.null(), z.literal('both'), z.string().uuid()]);

/**
 * Resolves the site_id a role is allowed to carry. Site roles must name a real site in
 * the org; org-wide roles are forced to null so a stale pin can't survive a promotion.
 */
async function resolveSite(
  admin: ReturnType<typeof createAdminClient>,
  orgId: string,
  role: AppRole,
  siteId: string | null,
): Promise<{ ok: true; siteId: string | null } | { ok: false; message: string }> {
  if (!SITE_ROLES.includes(role)) return { ok: true, siteId: null };
  if (!siteId) return { ok: false, message: 'Staff and managers must be assigned to a site.' };

  const { data: site } = await admin
    .from('sites').select('id').eq('id', siteId).eq('org_id', orgId).maybeSingle();
  if (!site) return { ok: false, message: 'That site is not part of this organisation.' };
  return { ok: true, siteId };
}

/** Finds an existing auth user by email, paging past the default page size. */
async function findUserByEmail(
  admin: ReturnType<typeof createAdminClient>,
  email: string,
): Promise<string | null> {
  const perPage = 1000;
  for (let page = 1; ; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage });
    if (error) return null;
    const match = data.users.find((user) => user.email?.toLowerCase() === email);
    if (match) return match.id;
    if (data.users.length < perPage) return null;
  }
}

/**
 * Adds someone to the organisation. When their login already belongs to another one, the first
 * call changes nothing and returns 'choose'; the pop-up posts the same details back with a choice.
 */
export async function addPerson(_prev: PersonFormState, formData: FormData): Promise<PersonFormState> {
  const { admin, user } = await requireAdmin();

  const parsed = NewPerson.safeParse({
    org_id: String(formData.get('org_id') ?? ''),
    email: String(formData.get('email') ?? ''),
    full_name: String(formData.get('full_name') ?? ''),
    role: formData.get('role'),
    site_id: blank(formData.get('site_id')),
  });
  if (!parsed.success) return { status: 'error', message: firstIssue(parsed.error) };
  const { org_id, email, full_name } = parsed.data;
  const choice = Choice.safeParse(blank(formData.get('choice')));
  if (!choice.success) return { status: 'error', message: 'That choice was not valid.' };

  if (!(await isActiveOrganisation(admin, org_id))) {
    return { status: 'error', message: 'That organisation is archived or no longer exists.' };
  }

  const site = await resolveSite(admin, org_id, parsed.data.role, parsed.data.site_id);
  if (!site.ok) return { status: 'error', message: site.message };

  // Create the login, or fall back to the existing account for a known email. An existing
  // user keeps their password, so there is no new one to hand back — the state differs.
  const password = tempPassword();
  const created = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name },
  });

  let userId = created.data.user?.id ?? null;
  const isNew = !created.error;
  if (created.error) {
    userId = await findUserByEmail(admin, email);
    if (!userId) return { status: 'error', message: `Could not create the account: ${created.error.message}` };
  }

  let transferFrom: OtherMembership | undefined;
  if (!isNew) {
    const { data: memberships, error: membershipsError } = await admin
      .from('memberships')
      .select('id, org_id, role, orgs(name, status)')
      .eq('user_id', userId!);
    if (membershipsError) {
      return { status: 'error', message: `Could not check their other organisations (${membershipsError.code}).` };
    }

    // Someone already in this organisation has nothing to choose: the add below says so.
    const alreadyHere = memberships.some((m) => m.org_id === org_id);
    const elsewhere = memberships.map((m) => ({
      membershipId: m.id,
      orgName: m.orgs.name,
      role: m.role,
      archived: m.orgs.status === 'archived',
    }));
    if (!alreadyHere && elsewhere.length > 0 && !choice.data) {
      // Staff work at one organisation at a time, whether they are staff here or there.
      const canAddToBoth = !elsewhere.some((m) =>
        !m.archived && (m.role === 'staff' || parsed.data.role === 'staff'));
      return { status: 'choose', person: parsed.data, elsewhere, canAddToBoth };
    }

    if (choice.data && choice.data !== 'both') {
      transferFrom = elsewhere.find((m) => m.membershipId === choice.data);
      if (!transferFrom) {
        return { status: 'error', message: 'They are no longer in that organisation. Add them again.' };
      }
    }
  }

  const membership = {
    p_org_id: org_id,
    p_site_id: site.siteId,
    p_role: parsed.data.role,
    p_email: email,
  };
  const { error } = transferFrom
    ? await user.rpc('transfer_organisation_member', { ...membership, p_membership_id: transferFrom.membershipId })
    : await user.rpc('add_organisation_member', { ...membership, p_user_id: userId! });

  if (error) {
    if (isNew && userId) await admin.auth.admin.deleteUser(userId);
    // unique (user_id, org_id): one membership per person, so a move is an update, not an add.
    if (error.code === '23505') {
      return { status: 'error', message: 'That person is already in this organisation. To move them, change their site or role in the list.' };
    }
    if (error.code === '23P01') {
      return { status: 'error', message: 'Staff can’t work in two organisations at once. Remove them from the others first.' };
    }
    // Leaving the organisation that makes you a platform admin takes away the right to add.
    if (transferFrom && error.code === '42501') {
      return { status: 'error', message: `You can’t transfer yourself out of ${transferFrom.orgName}, because your platform admin access comes from it.` };
    }
    return { status: 'error', message: `Could not add the membership (${error.code ?? 'unknown'}).` };
  }

  revalidateOrganisation(org_id);
  if (transferFrom) return { status: 'transferred', email, fromOrg: transferFrom.orgName };
  return isNew
    ? { status: 'created', email, tempPassword: password }
    : { status: 'linked', email };
}

export type PasswordResetState =
  | { status: 'idle' }
  | { status: 'error'; message: string }
  | { status: 'reset'; email: string; tempPassword: string; auditWarning: boolean };

export async function resetMemberPassword(
  _prev: PasswordResetState,
  formData: FormData,
): Promise<PasswordResetState> {
  const { admin, user } = await requireAdmin();
  const membershipId = z.string().uuid().safeParse(String(formData.get('membership_id') ?? ''));
  if (!membershipId.success) return { status: 'error', message: 'That membership was not valid.' };

  const { data: membership } = await admin
    .from('memberships')
    .select('id, user_id, org_id')
    .eq('id', membershipId.data)
    .maybeSingle();
  if (!membership) return { status: 'error', message: 'That person is no longer a member.' };
  if (!(await isActiveOrganisation(admin, membership.org_id))) {
    return { status: 'error', message: 'Passwords cannot be reset for an archived organisation.' };
  }

  const { error: auditPreflightError } = await user.rpc('write_audit', {
    p_action: 'platform_admin.password_reset_requested',
    p_org_id: membership.org_id,
    p_subject_type: 'membership',
    p_subject_id: membership.id,
  });
  if (auditPreflightError) {
    return { status: 'error', message: 'The password was not changed because audit logging is unavailable.' };
  }

  const password = tempPassword();
  const { data, error } = await admin.auth.admin.updateUserById(
    membership.user_id,
    { password },
  );
  if (error || !data.user) {
    return {
      status: 'error',
      message: `Could not reset the password: ${error?.message ?? 'unknown error'}`,
    };
  }

  const { error: auditError } = await user.rpc('write_audit', {
    p_action: 'platform_admin.reset_password',
    p_org_id: membership.org_id,
    p_subject_type: 'membership',
    p_subject_id: membership.id,
    p_detail: { email: data.user.email ?? null },
  });

  revalidateOrganisation(membership.org_id);
  return {
    status: 'reset',
    email: data.user.email ?? 'the member',
    tempPassword: password,
    auditWarning: Boolean(auditError),
  };
}

const UpdateRole = z.object({
  membership_id: z.string().uuid(),
  role,
  site_id: z.union([z.null(), z.string().uuid()]),
});

export async function updateMemberRole(formData: FormData): Promise<void> {
  const { admin, user } = await requireAdmin();

  const parsed = UpdateRole.safeParse({
    membership_id: String(formData.get('membership_id') ?? ''),
    role: formData.get('role'),
    site_id: blank(formData.get('site_id')),
  });
  if (!parsed.success) return;

  const { data: membership } = await admin
    .from('memberships')
    .select('id, org_id, role, site_id')
    .eq('id', parsed.data.membership_id)
    .maybeSingle();
  if (!membership) return;
  if (!(await isActiveOrganisation(admin, membership.org_id))) return;

  // The site rule applies on update too: a promotion to an org-wide role nulls the pin.
  const site = await resolveSite(admin, membership.org_id, parsed.data.role, parsed.data.site_id);
  if (!site.ok) return;

  // Same role at another site is a transfer, which also takes the choice about history.
  const isTransfer = membership.role === parsed.data.role && site.siteId !== null
    && membership.site_id !== null && site.siteId !== membership.site_id;
  const { error } = isTransfer
    ? await user.rpc('transfer_site_member', {
        p_membership_id: membership.id,
        p_site_id: site.siteId!,
        p_share_history: formData.get('share_history') === 'on',
      })
    : await user.rpc('update_organisation_member', {
        p_membership_id: membership.id,
        p_role: parsed.data.role,
        p_site_id: site.siteId,
      });
  if (error) return;

  revalidateOrganisation(membership.org_id);
}

/** Unlinks a person from the organisation. The auth login itself is left intact. */
export async function removeMember(formData: FormData): Promise<void> {
  const { user } = await requireAdmin();

  const membershipId = z.string().uuid().safeParse(String(formData.get('membership_id') ?? ''));
  if (!membershipId.success) return;

  const { data: orgId, error } = await user.rpc('remove_organisation_member', {
    p_membership_id: membershipId.data,
  });
  if (error) return;
  if (orgId) revalidateOrganisation(orgId);
}
