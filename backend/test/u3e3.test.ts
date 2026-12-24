// U3e wiring: studio / present runtimes in api-identity (env set => flow + objects wired; env unset => fail closed), work-tag, workers' tenant-only use.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { wireStudioPresent } from '../src/lambda/studio-present-flow.ts';
import { studioRuntime, resetStudioRuntime } from '../src/jobs/studio/runtime.ts';
import { presentRuntime, resetPresentRuntime } from '../src/jobs/present/runtime.ts';
import { CMS_TAG } from '../src/api/cms/objects.ts';

const ARN = (n: string) => `arn:aws:states:ap-northeast-1:1:stateMachine:${n}`;
test('wireStudioPresent: env unset => nothing wired, mode off (routes answer 503 FEATURE_OFF)', () => {
  resetStudioRuntime(); resetPresentRuntime();
  assert.deepEqual(wireStudioPresent({}), { studio: false, present: false });
  for (const r of [studioRuntime(), presentRuntime()]) { assert.equal(r.mode, 'off'); assert.equal(r.flow, undefined); assert.equal(r.objects, undefined); assert.equal((r as { generator?: unknown }).generator, undefined); }
});
test('wireStudioPresent: ARNs + bucket set => flow and objects wired, still no generator / images / render', () => {
  resetStudioRuntime(); resetPresentRuntime();
  assert.deepEqual(wireStudioPresent({ STUDIO_FLOW_ARN: ARN('s'), PRESENT_FLOW_ARN: ARN('p'), CMS_BUCKET: 'b', BROKER_FUNCTION: 'f', STUDIO_AI_MODE: 'off', PRESENT_AI_MODE: 'off' }), { studio: true, present: true });
  for (const r of [studioRuntime(), presentRuntime()]) { assert.ok(r.flow); assert.ok(r.objects); assert.equal(r.mode, 'off'); assert.equal(r.images, undefined); assert.equal(r.render, undefined); assert.equal((r as { generator?: unknown }).generator, undefined); }
  resetStudioRuntime(); resetPresentRuntime();
});
test('wireStudioPresent: ARN without bucket => flow only (objects stay unwired, fail closed)', () => {
  resetStudioRuntime(); resetPresentRuntime();
  wireStudioPresent({ STUDIO_FLOW_ARN: ARN('s') });
  assert.ok(studioRuntime().flow); assert.equal(studioRuntime().objects, undefined); assert.equal(presentRuntime().flow, undefined);
  resetStudioRuntime(); resetPresentRuntime();
});
test('work objects are tagged cms-kind=work (studio brief/generate and present image2html)', () => {
  assert.equal(CMS_TAG.work, 'cms-kind=work');
  for (const f of ['../src/jobs/studio/steps.ts', '../src/jobs/present/steps.ts']) {
    const src = readFileSync(new URL(f, import.meta.url), 'utf8');
    const puts = src.split('\n').filter((l) => /put\(wk,/.test(l));
    assert.ok(puts.length > 0); for (const l of puts) assert.match(l, /CMS_TAG\.work/);
  }
});
test('worker steps use the tenant port only (workers hold no global role)', () => {
  for (const f of ['../src/jobs/studio/steps.ts', '../src/jobs/present/steps.ts']) assert.doesNotMatch(readFileSync(new URL(f, import.meta.url), 'utf8'), /ports\.global|\.global\(/);
});
