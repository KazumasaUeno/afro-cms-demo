import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dynamoCounterStore } from '../src/api/identity/adapters/counterDynamo.ts';
import { cognitoAuthPort } from '../src/api/identity/adapters/cognitoAuth.ts';
import type { CounterItem } from '../src/api/identity/auth/lockStore.ts';

const item: CounterItem = { PK: 'h', failCount: 1, lockEvents: [], lockLog: [], ver: 2 };
const err = (n: string) => Object.assign(new Error(`secret detail ${n}`), { name: n });

test('counter put: new item uses attribute_not_exists, update uses ver condition; condition failure => false; other errors propagate', async () => {
  const sent: { input: Record<string, unknown> }[] = [];
  let fail: Error | null = null;
  const s = dynamoCounterStore({ send: async (c) => { sent.push(c as { input: Record<string, unknown> }); if (fail) throw fail; return {}; } }, 'tbl');
  assert.equal(await s.put(item, null), true);
  assert.equal(sent[0]!.input.ConditionExpression, 'attribute_not_exists(PK)');
  assert.equal(await s.put(item, 2), true);
  assert.deepEqual(sent[1]!.input.ExpressionAttributeValues, { ':v': 2 });
  fail = err('ConditionalCheckFailedException'); assert.equal(await s.put(item, 2), false);
  fail = err('ProvisionedThroughputExceededException'); await assert.rejects(s.put(item, 2));
  assert.equal(sent[0]!.input.TableName, 'tbl');
});
test('cognito adapter maps outcomes without leaking messages', async () => {
  const mk = (e: Error | null, res: unknown = {}) => cognitoAuthPort({ send: async () => { if (e) throw e; return res; } }, { userPoolId: 'p', internalClientId: 'c' });
  assert.deepEqual(await mk(err('UserNotFoundException')).adminInitiateAuth('u', 'p'), { kind: 'unknownUser' });
  assert.deepEqual(await mk(err('NotAuthorizedException')).adminInitiateAuth('u', 'p'), { kind: 'badCredentials' });
  assert.deepEqual(await mk(Object.assign(new Error('Password attempts exceeded'), { name: 'NotAuthorizedException' })).adminInitiateAuth('u', 'p'), { kind: 'cognitoLocked' });
  assert.deepEqual(await mk(err('InternalErrorException')).adminInitiateAuth('u', 'p'), { kind: 'error', name: 'InternalErrorException' });
  assert.deepEqual(await mk(null, { ChallengeName: 'SOFTWARE_TOKEN_MFA', Session: 'S' }).adminInitiateAuth('u', 'p'), { kind: 'mfa', session: 'S' });
  assert.deepEqual(await mk(null, { AuthenticationResult: {} }).adminInitiateAuth('u', 'p'), { kind: 'tokens' });
  assert.deepEqual(await mk(null, { ChallengeName: 'NEW_PASSWORD_REQUIRED', Session: 'S' }).adminInitiateAuth('u', 'p'), { kind: 'badCredentials' });
  assert.deepEqual(await mk(err('CodeMismatchException')).adminRespondTotp('u', 's', '1'), { kind: 'bad' });
  assert.equal(await mk(null, { UserMFASettingList: ['SOFTWARE_TOKEN_MFA'] }).mfaEnrolled('u'), true);
  await mk(err('UserNotFoundException')).adminUserGlobalSignOut('u'); // ignored
  await assert.rejects(mk(err('InternalErrorException')).adminUserGlobalSignOut('u'));
});
