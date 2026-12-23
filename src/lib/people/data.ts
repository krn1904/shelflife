import 'server-only';
import type { SessionSite } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import type { AppRole } from '@/lib/supabase/types';

export type SitePerson = {
  membershipId: string;
  userId: string;
  name: string;
  email: string;
  role: AppRole;
  /** Every site they have worked at, this one included. */
  pastSiteIds: string[];
};

const ROLE_ORDER: Record<AppRole, number> = { manager: 0, staff: 1, owner: 2, platform_admin: 3 };

/** The sites each person has worked at. Service key: the table is closed to signed-in users. */
export async function loadPastSites(userIds: string[]): Promise<Map<string, string[]>> {
  if (userIds.length === 0) return new Map();
  const { data } = await createAdminClient()
    .from('site_work_history')
    .select('user_id, site_id')
    .in('user_id', userIds);
  const sitesByUser = new Map<string, string[]>();
  for (const row of data ?? []) {
    sitesByUser.set(row.user_id, [...(sitesByUser.get(row.user_id) ?? []), row.site_id]);
  }
  return sitesByUser;
}

/**
 * The organisation's other sites, for someone to be transferred to. Service key, because a
 * manager can only see their own site; only the names are used.
 */
export async function loadTransferSites(site: SessionSite): Promise<{ id: string; name: string }[]> {
  const { data } = await createAdminClient()
    .from('sites')
    .select('id, name')
    .eq('org_id', site.orgId)
    .neq('id', site.id)
    .order('name');
  return data ?? [];
}

/**
 * The managers and staff pinned to one site, managers first, then by name.
 *
 * Memberships are read as the signed-in user, so RLS decides who can be listed; only those
 * ids are then looked up with the service key, for the email to show beside each name.
 */
export async function loadSitePeople(site: SessionSite): Promise<SitePerson[]> {
  const supabase = await createClient();
  const { data: rows } = await supabase
    .from('memberships')
    .select('id, user_id, role')
    .eq('org_id', site.orgId)
    .eq('site_id', site.id)
    .in('role', ['staff', 'manager']);
  if (!rows || rows.length === 0) return [];

  const ids = rows.map((r) => r.user_id);
  const admin = createAdminClient();
  const [{ data: profiles }, users, pastSites] = await Promise.all([
    supabase.from('profiles').select('id, full_name').in('id', ids),
    Promise.all(ids.map((id) => admin.auth.admin.getUserById(id))),
    loadPastSites(ids),
  ]);
  const names = new Map((profiles ?? []).map((p) => [p.id, p.full_name]));
  const emails = new Map(users.flatMap(({ data }) => (data.user ? [[data.user.id, data.user.email ?? '']] : [])));

  return rows
    .map((r) => ({
      membershipId: r.id,
      userId: r.user_id,
      name: names.get(r.user_id) || emails.get(r.user_id) || 'Unnamed',
      email: emails.get(r.user_id) ?? '',
      role: r.role,
      pastSiteIds: pastSites.get(r.user_id) ?? [],
    }))
    .sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || a.name.localeCompare(b.name));
}
