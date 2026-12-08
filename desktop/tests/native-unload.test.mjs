import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { closeGuardedWindow } from '../src/native-unload.ts';
import { shouldRetainOdDocumentAfterLogin } from '../src/auth-handoff.ts';

function windowFixture({ veto = false, allow = false } = {}) {
  const win = new EventEmitter();
  const contents = new EventEmitter();
  let destroyed = false;
  let vetoCount = 0;
  win.webContents = contents;
  win.isDestroyed = contents.isDestroyed = () => destroyed;
  contents.on('will-prevent-unload', event => {
    vetoCount++;
    if (allow) event.preventDefault();
  });
  win.close = () => {
    if (veto) {
      const event = {
        defaultPrevented: false,
        preventDefault() { this.defaultPrevented = true; },
      };
      contents.emit('will-prevent-unload', event);
      if (!event.defaultPrevented) return;
    }
    destroyed = true;
    win.emit('closed');
  };
  return { win, contents, getVetoCount: () => vetoCount };
}

test('guarded transition waits for window close and does not prompt for a clean document', async () => {
  const { win, getVetoCount } = windowFixture();
  assert.equal(await closeGuardedWindow(win), true);
  assert.equal(win.isDestroyed(), true);
  assert.equal(getVetoCount(), 0);
});

test('guarded transition stops on an unload veto and releases its temporary listeners', async () => {
  const { win, contents, getVetoCount } = windowFixture({ veto: true });
  assert.equal(await closeGuardedWindow(win), false);
  assert.equal(win.isDestroyed(), false);
  assert.equal(win.listenerCount('closed'), 0);
  assert.equal(contents.listenerCount('will-prevent-unload'), 1);
  assert.equal(await closeGuardedWindow(win), false);
  assert.equal(getVetoCount(), 2, 'approval is never carried to another attempt');
});

test('explicit native confirmation overrides only the current unload veto', async () => {
  const { win, getVetoCount } = windowFixture({ veto: true, allow: true });
  assert.equal(await closeGuardedWindow(win), true);
  assert.equal(win.isDestroyed(), true);
  assert.equal(getVetoCount(), 1);
});

test('OD handoff retains a mounted document only on a safe same-page return', () => {
  const origin = 'https://od.example.test';
  const current = origin + '/motion/editor/example?panel=assets#timeline';
  assert.equal(shouldRetainOdDocumentAfterLogin(current, origin), true);
  assert.equal(shouldRetainOdDocumentAfterLogin(current, origin, '/motion/editor/example?panel=assets#timeline'), true);
  assert.equal(shouldRetainOdDocumentAfterLogin(current, origin, '/motion/explore'), false);
  assert.equal(shouldRetainOdDocumentAfterLogin(origin + '/auth/login', origin), false);
  assert.equal(shouldRetainOdDocumentAfterLogin('https://other.example.test/motion/explore', origin), false);
  assert.equal(shouldRetainOdDocumentAfterLogin('file:///retry.html', origin), false);
  assert.equal(shouldRetainOdDocumentAfterLogin(current, origin, '//other.example.test/'), false);
});

test('OD sign-in coalesces a support probe for the same window and allows a new attempt after cancellation', async () => {
  const { createOdLoginStartGate } = await import('../src/auth-handoff.ts');
  const gate = createOdLoginStartGate();
  const window = {};
  const probe = Promise.withResolvers();
  let starts = 0;
  const begin = async isCurrent => {
    await probe.promise;
    if (!isCurrent()) return 'canceled';
    starts++;
    return 'opened';
  };

  const first = gate.start(window, begin);
  const duplicate = gate.start(window, begin);
  assert.equal(first, duplicate);
  gate.cancel();
  const next = gate.start(window, begin);
  assert.notEqual(first, next);
  probe.resolve();
  assert.equal(await first, 'canceled');
  assert.equal(await next, 'opened');
  assert.equal(starts, 1);
  assert.equal(await gate.start(window, begin), 'opened');
  assert.equal(starts, 2);
});

test('canceling a pending OD support probe emits a terminal login state without opening a browser', async () => {
  const { DesktopAuthHandoffManager } = await import('../src/auth-handoff.ts');
  let emitted;
  const manager = new DesktopAuthHandoffManager({
    studioOrigin: 'https://od.example.test',
    openExternal: () => assert.fail('no browser should open'),
    exchangeFetch: () => assert.fail('no exchange should run'),
  });
  manager.subscribe(state => { emitted = state; });
  assert.equal(manager.cancelLogin(true).status, 'canceled');
  assert.equal(emitted.status, 'canceled');
  manager.dispose();
});
