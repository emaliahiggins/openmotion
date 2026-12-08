import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DesktopAnalyticsOutbox } from '../src/analytics-outbox.ts';
import { DesktopTelemetryCollector } from '../src/telemetry.ts';

const origin = 'https://studio.example.test';
const other = 'https://other.example.test';
const event = { outcome: 'ok', duration_ms: 42 };
const version = '0.2.2-test.17';

test('native lifecycle outbox scopes events to the originating Studio and replays crashes only on the next launch', () => {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'desktop-analytics-'));
  const options = { dataDir, version, channel: 'test', isEnabled: () => true };
  try {
    const first = new DesktopAnalyticsOutbox(options);
    first.begin(origin);
    first.record(origin, 'desktop_launch_result', event);
    first.record(origin, 'desktop_auth_handoff_result', { outcome: 'authenticated', duration_ms: 500 });
    first.record(origin, 'desktop_crash_event', { crash_kind: 'renderer_gone' });
    first.record(origin, 'desktop_launch_result', { ...event, private_path: '/secret' });
    assert.deepEqual(first.pending(other), []);
    const pending = first.pending(origin);
    assert.deepEqual(pending.map(packet => packet.event), ['desktop_launch_result', 'desktop_auth_handoff_result']);
    first.acknowledge(other, [pending[0].event_id]);
    assert.deepEqual(first.pending(origin), pending);
    first.acknowledge(origin, [pending[0].event_id]);
    const next = new DesktopAnalyticsOutbox(options);
    assert.deepEqual(next.pending(origin).map(packet => packet.event), ['desktop_auth_handoff_result', 'desktop_crash_event']);
    assert.equal(next.pending(origin)[0].event_id, pending[1].event_id);
    assert.equal(next.pending(origin)[1].properties.crash_kind, 'renderer_gone');
    next.acknowledge(origin, next.pending(origin).map(packet => packet.event_id));
    next.begin(origin);
    next.end();
    assert.deepEqual(new DesktopAnalyticsOutbox(options).pending(origin), []);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('unclean exits are recovered once and environment/user opt-out erases pending analytics', () => {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'desktop-analytics-'));
  const options = { dataDir, version, channel: 'test', isEnabled: () => enabled };
  let enabled = true;
  try {
    const first = new DesktopAnalyticsOutbox(options);
    first.begin(origin);
    const next = new DesktopAnalyticsOutbox(options);
    assert.equal(next.pending(origin)[0].properties.crash_kind, 'unclean_exit');
    assert.equal(next.pending(origin).length, 1);
    enabled = false;
    next.clear();
    next.record(origin, 'desktop_launch_result', event);
    assert.deepEqual(next.pending(origin), []);
    enabled = true;
    assert.deepEqual(new DesktopAnalyticsOutbox(options).pending(origin), []);
    const dnt = new DesktopTelemetryCollector({
      dataDir, channel: 'test', platform: 'darwin', arch: 'arm64', shellVersion: version,
      env: { DO_NOT_TRACK: '1' },
    });
    assert.equal(dnt.setEnabled(true).enabled, false);
    assert.equal(dnt.getSummary().locked, true);
    const disabled = new DesktopAnalyticsOutbox({ ...options, isEnabled: () => dnt.isEnabled() });
    disabled.record(origin, 'desktop_launch_result', event);
    assert.deepEqual(disabled.pending(origin), []);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});
