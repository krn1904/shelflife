import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canManageRole, canMoveOrRemove, canShareHistory, rolesManagedBy } from './rules';

test('owners and platform admins manage staff and managers', () => {
  for (const caller of ['owner', 'platform_admin'] as const) {
    assert.deepEqual(rolesManagedBy(caller), ['staff', 'manager'], caller);
  }
});

test('managers manage staff only; staff manage nobody', () => {
  assert.deepEqual(rolesManagedBy('manager'), ['staff']);
  assert.equal(canManageRole('manager', 'manager'), false);
  assert.deepEqual(rolesManagedBy('staff'), []);
});

test('nobody adds an owner or platform admin from here', () => {
  for (const caller of ['platform_admin', 'owner', 'manager', 'staff'] as const) {
    assert.equal(canManageRole(caller, 'owner'), false, caller);
    assert.equal(canManageRole(caller, 'platform_admin'), false, caller);
  }
});

test('transfer and remove show for roles you manage, never for yourself', () => {
  const owner = { role: 'owner' as const, userId: 'o' };
  const manager = { role: 'manager' as const, userId: 'm' };
  assert.equal(canMoveOrRemove(owner, { role: 'manager', userId: 'm' }), true);
  assert.equal(canMoveOrRemove(manager, { role: 'staff', userId: 's' }), true);
  assert.equal(canMoveOrRemove(manager, { role: 'manager', userId: 'm2' }), false);
  assert.equal(canMoveOrRemove(manager, manager), false);
  assert.equal(canMoveOrRemove(owner, { role: 'owner', userId: 'o2' }), false);
});

test('history is offered only to staff going back to a site they know', () => {
  assert.equal(canShareHistory('staff', ['coburg'], 'coburg'), true);
  assert.equal(canShareHistory('staff', ['coburg'], 'preston'), false, 'new to the site');
  assert.equal(canShareHistory('manager', ['coburg'], 'coburg'), false, 'managers see it all anyway');
});
