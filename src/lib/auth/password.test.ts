import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readNewPassword } from './password';

function form(password: string, confirm: string) {
  const data = new FormData();
  data.set('new_password', password);
  data.set('confirm_password', confirm);
  return data;
}

test('takes a password typed the same way twice', () => {
  assert.deepEqual(readNewPassword(form('milk-fridge', 'milk-fridge')), { ok: true, password: 'milk-fridge' });
});

test('refuses one that is too short, mistyped or missing', () => {
  assert.equal(readNewPassword(form('milk', 'milk')).ok, false);
  assert.equal(readNewPassword(form('milk-fridge', 'milk-fridgf')).ok, false);
  assert.equal(readNewPassword(new FormData()).ok, false);
});
