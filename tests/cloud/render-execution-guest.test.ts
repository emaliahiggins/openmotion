import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { serveGuest } from '../../src/render-execution/guest.ts';
import { createTransferIdentity, peerIdentityOptions } from '../../src/render-execution/identity.ts';
import { observeNetworkGate, requireNetworkGate, type GateTarget } from '../../src/render-execution/network-gate.ts';
import { jsonRequest, uploadFile, downloadFile } from '../../src/render-execution/wire.ts';
import { executionManifestDigest, parseExecutionManifest } from '../../src/render-execution/contract.ts';
import { parseCompletion } from '../../src/render-execution/results.ts';
import { buildRenderJob, type SchedulerConfig } from '../../src/render-execution/scheduler.ts';

const targets: GateTarget[] = [
  { category: 'public', ip: '192.0.2.1', port: 443 },
  { category: 'dns', ip: '192.0.2.2', port: 53 },
  { category: 'metadata-v4', ip: '169.254.169.254', port: 80 },
  { category: 'metadata-v6', ip: 'fd00:ec2::254', port: 80 },
  { category: 'kubernetes-api', ip: '192.0.2.3', port: 443 },
  { category: 'motion-api', ip: '192.0.2.4', port: 443 },
  { category: 'redis', ip: '192.0.2.5', port: 6379 },
  { category: 'postgres', ip: '192.0.2.6', port: 5432 },
];
const attempt = 'a'.repeat(32);
const inputIdentity = 'b'.repeat(64);
const hash = (value: Buffer) => createHash('sha256').update(value).digest('hex');

test('guest does not start its listener when any gate result is not denied', async () => {
  const deadlineMs = Date.now() + 60_000;
  let listened = false;
  await assert.rejects(serveGuest({
    attempt, deadlineMs, inputIdentity, role: 'runner',
    brokerCert: createTransferIdentity(attempt, 'broker', deadlineMs).cert,
    gateTargets: targets,
    observeGate: async values => observeNetworkGate(values, { tcp: async () => false, dns: async () => true }),
    preflight: async () => {}, operation: async () => assert.fail('must not execute'),
    port: 0, onListening: () => { listened = true; },
  }));
  assert.equal(listened, false);
});

test('guest accepts one frozen input after gate and returns only the fixed file slot', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'r1-guest-fixture-'));
  const controller = new AbortController();
  const deadlineMs = Date.now() + 60_000;
  const broker = createTransferIdentity(attempt, 'broker', deadlineMs);
  const source = Buffer.from('<html><p>Local fixture</p></html>');
  const output = Buffer.from('deterministic artifact');
  let invoked = 0;
  let guestTask: Promise<void> | undefined;
  try {
    const listener = await new Promise<{ certPem: string; port: number }>((resolve, reject) => {
      guestTask = serveGuest({
        role: 'runner', attempt, inputIdentity, deadlineMs, brokerCert: broker.cert,
        gateTargets: targets, signal: controller.signal, preflight: async () => {},
        observeGate: async values => observeNetworkGate(values, { tcp: async () => true, dns: async () => true }),
        port: 0, onListening: resolve,
        async operation(input) {
          invoked++;
          assert.deepEqual(await readFile(path.join(input.inputRoot, 'index.html')), source);
          const file = path.join(input.outputRoot, 'fixture.mp4');
          await writeFile(file, output, { flag: 'wx' });
          return { files: new Map([[0, file]]), yielded: false };
        },
      });
      void guestTask.catch(reject);
    });
    const client = { options: peerIdentityOptions({
      identity: broker, attempt, deadlineMs, peerPem: listener.certPem, ip: '127.0.0.1', port: listener.port,
    }) };
    const signal = AbortSignal.timeout(5000);
    const ready = await jsonRequest(client, 'GET', '/ready', undefined, signal) as { gate: unknown };
    requireNetworkGate(ready.gate, targets);
    const manifest = parseExecutionManifest({
      version: 1, attempt, deadlineMs, inputIdentity,
      operation: { kind: 'export', format: 'mp4', compositionPath: 'index.html', settings: {} },
      files: [{ path: 'index.html', bytes: source.length, sha256: hash(source), mimeType: 'text/html' }],
    });
    const accepted = await jsonRequest(client, 'POST', '/manifest', manifest, signal);
    assert.deepEqual(accepted, { manifestDigest: executionManifestDigest(manifest) });
    assert.equal(invoked, 0);
    const local = path.join(root, 'index.html');
    await writeFile(local, source);
    await uploadFile(client, '/input/0', local, source.length, signal);
    assert.equal(invoked, 0);
    await jsonRequest(client, 'POST', '/start', undefined, signal);
    // The fixed operation is only local file writes; wait for its bounded completion.
    let completed: unknown;
    for (let n = 0; n < 100; n++) {
      const status = await jsonRequest(client, 'GET', '/status', undefined, signal) as { state: string };
      if (status.state === 'completed') {
        completed = await jsonRequest(client, 'GET', '/completion', undefined, signal);
        break;
      }
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    const response = parseCompletion(completed, manifest, executionManifestDigest(manifest));
    assert.equal(invoked, 1);
    assert.equal(response.artifacts[0]?.sha256, hash(output));
    const target = path.join(root, 'result.mp4');
    await downloadFile({ client, route: '/output/0', target, bytes: output.length, sha256: hash(output), signal });
    assert.deepEqual(await readFile(target), output);
    await assert.rejects(jsonRequest(client, 'POST', '/start', undefined, signal));
  } finally {
    controller.abort();
    await guestTask;
    await rm(root, { recursive: true, force: true });
  }
});

test('scheduler Job templates contain one restricted guest and no credential references', () => {
  const image = 'ghcr.io/nexu-io/openmotion-render-runner@sha256:' + 'd'.repeat(64);
  const config: SchedulerConfig = {
    namespace: 'openmotion-render-fixtures',
    images: { runner: image, expectation: image, verifier: image },
    gateTargets: targets, fixtureInputs: new Set([inputIdentity]), enabled: true,
  };
  const deadlineMs = Date.now() + 60_000;
  const job = buildRenderJob({ config, role: 'runner', attempt, deadlineMs, inputIdentity,
    clientCertPem: createTransferIdentity(attempt, 'broker', deadlineMs).cert });
  const spec = (job as any).spec.template.spec;
  assert.equal(spec.automountServiceAccountToken, false);
  assert.equal(spec.enableServiceLinks, false);
  assert.equal(spec.containers.length, 1);
  assert.equal(spec.securityContext.runAsNonRoot, true);
  assert.equal(spec.containers[0].securityContext.readOnlyRootFilesystem, true);
  assert.deepEqual(spec.containers[0].securityContext.capabilities.drop, ['ALL']);
  assert.ok(spec.volumes.every((volume: any) => 'emptyDir' in volume));
  assert.ok(spec.containers[0].env.every((entry: any) => 'value' in entry && !('valueFrom' in entry)));
  assert.equal((job as any).spec.backoffLimit, 0);
});
