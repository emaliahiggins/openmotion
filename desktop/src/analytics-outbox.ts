import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { desktopAnalyticsEvents, type DesktopAnalyticsEvent } from '../../tracking/desktop-events.ts';
import { deviceContext, validPending, type Fields, type PendingEvent } from '../../tracking/core.ts';
import type { HostReleaseChannel } from '../../shared/desktop-contract.ts';

type ScopedEvent = { scope: string; packet: PendingEvent; deferred: boolean };
type Session = { scope: string; version: string; channel: HostReleaseChannel; crashRecorded?: boolean };
const scopeFor = (origin: string) => createHash('sha256').update(origin).digest('hex');
const validScope = (scope: unknown): scope is string => typeof scope === 'string' && /^[a-f0-9]{64}$/.test(scope);

function assertNotSymlink(file: string): void {
  try {
    if (lstatSync(file).isSymbolicLink()) throw new Error('Symbolic link');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

/** A bounded, origin-scoped native outbox. No network path exists in the main process. */
export class DesktopAnalyticsOutbox {
  private dir: string;
  private file: string;
  private items: ScopedEvent[] = [];
  private session: Session | undefined;

  private readonly options: {
    dataDir: string;
    version: string;
    channel: HostReleaseChannel;
    isEnabled: () => boolean;
  };

  constructor(options: DesktopAnalyticsOutbox['options']) {
    this.options = options;
    this.dir = path.join(options.dataDir, 'telemetry');
    this.file = path.join(this.dir, 'analytics-outbox.json');
    if (options.isEnabled()) {
      try {
        assertNotSymlink(this.dir);
        assertNotSymlink(this.file);
        const state = JSON.parse(readFileSync(this.file, 'utf8'));
        if (Array.isArray(state.items)) {
          for (const item of state.items.slice(-64)) {
            if (!item || !validScope(item.scope) || !item.packet) continue;
            // Deferred crashes are observations reported on the next launch, including
            // after an absence longer than the browser event freshness window.
            const packet = item.deferred === true && item.packet.event === 'desktop_crash_event'
              ? { ...item.packet, occurred_at: new Date().toISOString() } : item.packet;
            if (packet.entrypoint === 'studio' && validPending(desktopAnalyticsEvents, packet)) {
              this.items.push({ scope: item.scope, packet, deferred: false });
            }
          }
        }
        const previous = state.session as Session | undefined;
        if (previous && validScope(previous.scope) && previous.crashRecorded !== true) {
          this.enqueue(previous.scope, 'desktop_crash_event', {
            shell_version: previous.version, release_channel: previous.channel, crash_kind: 'unclean_exit',
          }, false);
        }
      } catch {
        // Missing/corrupt/unreadable analytics state cannot prevent startup.
      }
    }
    this.persist();
  }

  private persist(): void {
    let temp: string | undefined;
    try {
      assertNotSymlink(this.dir);
      assertNotSymlink(this.file);
      if (!this.options.isEnabled()) {
        rmSync(this.file, { force: true });
        return;
      }
      mkdirSync(this.dir, { recursive: true, mode: 0o700 });
      assertNotSymlink(this.dir);
      assertNotSymlink(this.file);
      temp = this.file + '.' + randomUUID();
      writeFileSync(temp, JSON.stringify({ items: this.items, session: this.session }), { mode: 0o600, flag: 'wx' });
      renameSync(temp, this.file);
    } catch {
      // Telemetry must never interrupt the desktop workflow.
    } finally {
      if (temp) {
        try { rmSync(temp, { force: true }); } catch { /* Best-effort cleanup. */ }
      }
    }
  }

  begin(origin: string): void {
    if (!this.options.isEnabled()) return;
    const scope = scopeFor(origin);
    if (this.session?.scope === scope) return;
    this.session = { scope, version: this.options.version, channel: this.options.channel };
    this.persist();
  }

  end(): void {
    this.session = undefined;
    this.persist();
  }

  clear(): void {
    this.items = [];
    this.end();
  }

  private enqueue(scope: string, event: DesktopAnalyticsEvent, properties: Fields, deferred: boolean): void {
    const packet: PendingEvent = {
      event, properties, event_id: randomUUID(), occurred_at: new Date().toISOString(),
      entrypoint: 'studio', ...deviceContext(),
    };
    if (!validPending(desktopAnalyticsEvents, packet)) return;
    this.items = [...this.items, { scope, packet, deferred }].slice(-64);
    this.persist();
  }

  record(origin: string, event: DesktopAnalyticsEvent, properties: Fields): void {
    if (!this.options.isEnabled()) return;
    const scope = scopeFor(origin);
    const crash = event === 'desktop_crash_event';
    if (crash && this.session?.scope === scope) this.session.crashRecorded = true;
    const duration = properties.duration_ms;
    const normalized = { ...properties };
    if (typeof duration === 'number' && Number.isFinite(duration)) {
      normalized.duration_ms = Math.min(86_400_000, Math.max(0, Math.round(duration)));
    }
    this.enqueue(scope, event, {
      ...normalized, shell_version: this.options.version, release_channel: this.options.channel,
    }, crash);
  }

  pending(origin: string): PendingEvent[] {
    if (!this.options.isEnabled()) return [];
    const scope = scopeFor(origin);
    return this.items.filter(item => !item.deferred && item.scope === scope &&
      validPending(desktopAnalyticsEvents, item.packet)).slice(0, 16).map(item => item.packet);
  }

  acknowledge(origin: string, ids: string[]): void {
    if (!this.options.isEnabled()) return;
    const scope = scopeFor(origin);
    const set = new Set(ids);
    this.items = this.items.filter(item => item.deferred || item.scope !== scope || !set.has(item.packet.event_id));
    this.persist();
  }
}
