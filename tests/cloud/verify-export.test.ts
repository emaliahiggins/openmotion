import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { verifyExport } from '../../scripts/verify-export.ts';
import { mediaBytes } from '../media-fixtures.ts';

test('seek checks use encoded frames while duration checks enforce the authored tolerance', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'motion-verify-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'two-frames.mp4');
  await writeFile(file, await mediaBytes('video'));
  const spec = { width: 32, height: 24, fps: 10, audio: 'optional' as const };
  const within = await verifyExport(file, { ...spec, duration: 0.24 });
  assert.equal(within.status, 'passed', JSON.stringify(within.checks));
  const outside = await verifyExport(file, { ...spec, duration: 0.42 });
  assert.equal(outside.status, 'failed');
  assert.equal(outside.checks.find(check => check.name === 'decoded-duration')?.reason, 'expectation_mismatch');
});
