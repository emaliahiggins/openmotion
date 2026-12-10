export type SwrCacheScope = 'public' | 'private';

type SwrEnvelope<T> = {
  v: 1;
  savedAt: number;
  expiresAt: number;
  data: T;
};

const STORAGE_PREFIX = 'om:swr:v1:';
const PRIVATE_SCOPE_STORAGE_KEY = 'om:swr:v1:private-scope';
const ACCOUNT_CHANGE_STORAGE_KEY = 'om:account-change';
const DEFAULT_PUBLIC_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_PRIVATE_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_PUBLIC_BYTES = 512 * 1024;
const MAX_PRIVATE_BYTES = 256 * 1024;

const memoryCache = new Map<string, SwrEnvelope<unknown>>();
let activePrivateScope: string | null | undefined = undefined;
let testModeOverride: boolean | null = null;
let privateCacheEpoch = 0;
let privateCacheController = new AbortController();
const privateCacheListeners = new Set<() => void>();
const remoteAccountListeners = new Set<(signedOut: boolean) => void>();

/** A tab-local generation shared by private caches and asynchronous reads. */
export function getPrivateCacheEpoch(): number { return privateCacheEpoch; }
export function getPrivateCacheSignal(): AbortSignal { return privateCacheController.signal; }

export function subscribePrivateCacheInvalidation(listener: () => void): () => void {
  privateCacheListeners.add(listener);
  return () => { privateCacheListeners.delete(listener); };
}

export function subscribeRemoteAccountChange(listener: (signedOut: boolean) => void): () => void {
  remoteAccountListeners.add(listener);
  return () => { remoteAccountListeners.delete(listener); };
}

function invalidatePrivateCaches(remote = false): void {
  if (remote) clearSwrMemory('private');
  else clearSwrScope('private');
  const previous = privateCacheController;
  privateCacheController = new AbortController();
  privateCacheEpoch++;
  previous.abort();
  for (const listener of [...privateCacheListeners]) {
    try { listener(); } catch { /* One subscriber must not prevent other stores from retiring. */ }
  }
}

function isTestRuntime(): boolean {
  if (testModeOverride !== null) return !testModeOverride;
  const metaEnv = (import.meta as ImportMeta & { env?: { MODE?: string } }).env;
  if (metaEnv?.MODE === 'test') return true;
  if (typeof process !== 'undefined' && process.env?.VITEST) return true;
  return false;
}

function getStorage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function persistedScope(): string | null {
  try { return getStorage()?.getItem(PRIVATE_SCOPE_STORAGE_KEY)?.trim() || null; }
  catch { return null; }
}

function readAccountChange(): string | null {
  try { return getStorage()?.getItem(ACCOUNT_CHANGE_STORAGE_KEY) ?? null; }
  catch { return null; }
}

let lastAccountChange = readAccountChange();

function broadcastAccountChange(signedOut: boolean): void {
  try {
    lastAccountChange = JSON.stringify({ revision: crypto.randomUUID(), signedOut });
    getStorage()?.setItem(ACCOUNT_CHANGE_STORAGE_KEY, lastAccountChange);
  } catch { /* Local invalidation still holds when storage is unavailable. */ }
}

export function getPrivateSwrIdentity(): string | null {
  if (activePrivateScope !== undefined) {
    return activePrivateScope;
  }
  const storage = getStorage();
  if (!storage) return null;
  try {
    const persisted = storage.getItem(PRIVATE_SCOPE_STORAGE_KEY);
    activePrivateScope = persisted && persisted.trim() ? persisted.trim() : null;
    return activePrivateScope;
  } catch {
    return null;
  }
}

/**
 * Binds private SWR snapshots to the verified account + workspace identity.
 * Any identity switch (user change, workspace switch, or sign-out) immediately
 * clears previously cached private entries so cross-account/cross-workspace
 * data is never restored from storage.
 */
export function setPrivateSwrIdentity(
  identity: { userId?: string | null; workspaceId?: string | null } | null,
): boolean {
  const userPart = identity?.userId?.trim() || '';
  const workspacePart = identity?.workspaceId?.trim() || '';
  const nextScope = userPart ? `${userPart}:${workspacePart}` : null;
  const currentScope = getPrivateSwrIdentity();
  if (currentScope === nextScope) {
    return false;
  }
  activePrivateScope = nextScope;
  invalidatePrivateCaches();
  const storage = getStorage();
  if (storage) {
    try {
      if (nextScope) {
        storage.setItem(PRIVATE_SCOPE_STORAGE_KEY, nextScope);
      } else {
        storage.removeItem(PRIVATE_SCOPE_STORAGE_KEY);
      }
    } catch {
      // Ignore storage write failures.
    }
  }
  broadcastAccountChange(false);
  return true;
}

function fullKey(scope: SwrCacheScope, key: string): string | null {
  if (scope === 'private') {
    const identity = getPrivateSwrIdentity();
    if (!identity) return null;
    return `${STORAGE_PREFIX}private:${identity}:${key}`;
  }
  return `${STORAGE_PREFIX}${scope}:${key}`;
}

export function setSwrCacheEnabledForTests(enabled: boolean | null): void {
  testModeOverride = enabled;
}

export function readSwrCache<T>(scope: SwrCacheScope, key: string): T | null {
  if (isTestRuntime()) return null;
  const k = fullKey(scope, key);
  if (!k) return null;
  const now = Date.now();
  const inMem = memoryCache.get(k);
  if (inMem) {
    if (inMem.expiresAt > now) return inMem.data as T;
    memoryCache.delete(k);
  }
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(k);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SwrEnvelope<T>> | null;
    if (!parsed || parsed.v !== 1 || typeof parsed.expiresAt !== 'number' || !Number.isFinite(parsed.expiresAt) || !('data' in parsed)) {
      storage.removeItem(k);
      return null;
    }
    if (parsed.expiresAt <= now) {
      storage.removeItem(k);
      return null;
    }
    const envelope: SwrEnvelope<T> = {
      v: 1,
      savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : now,
      expiresAt: parsed.expiresAt,
      data: parsed.data as T,
    };
    memoryCache.set(k, envelope);
    return envelope.data;
  } catch {
    try { storage.removeItem(k); } catch {}
    return null;
  }
}

export function writeSwrCache<T>(
  scope: SwrCacheScope,
  key: string,
  data: T,
  ttlMs = scope === 'public' ? DEFAULT_PUBLIC_TTL_MS : DEFAULT_PRIVATE_TTL_MS,
): void {
  if (isTestRuntime()) return;
  const k = fullKey(scope, key);
  if (!k) return;
  const now = Date.now();
  const envelope: SwrEnvelope<T> = {
    v: 1,
    savedAt: now,
    expiresAt: now + Math.max(1000, ttlMs),
    data,
  };
  memoryCache.set(k, envelope);
  const storage = getStorage();
  if (!storage) return;
  try {
    const serialized = JSON.stringify(envelope);
    const maxBytes = scope === 'public' ? MAX_PUBLIC_BYTES : MAX_PRIVATE_BYTES;
    if (serialized.length > maxBytes) return;
    storage.setItem(k, serialized);
  } catch {
    // Ignore storage quota / privacy mode errors; in-memory cache still serves the session.
  }
}

function clearSwrMemory(scope: SwrCacheScope): void {
  const prefix = `${STORAGE_PREFIX}${scope}:`;
  for (const key of [...memoryCache.keys()]) {
    if (key.startsWith(prefix)) memoryCache.delete(key);
  }
}

export function clearSwrScope(scope: SwrCacheScope): void {
  clearSwrMemory(scope);
  const prefix = `${STORAGE_PREFIX}${scope}:`;
  const storage = getStorage();
  if (!storage) return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (k && k.startsWith(prefix)) keysToRemove.push(k);
    }
    for (const k of keysToRemove) storage.removeItem(k);
  } catch {
    // Ignore storage enumeration failures.
  }
}

export function clearPrivateSwrCache(reason: 'transition' | 'logout' | 'unauthorized' = 'transition'): void {
  const hadScope = getPrivateSwrIdentity() !== null;
  activePrivateScope = null;
  invalidatePrivateCaches();
  const storage = getStorage();
  if (storage) {
    try {
      storage.removeItem(PRIVATE_SCOPE_STORAGE_KEY);
    } catch {
      // Ignore storage removal errors.
    }
  }
  if (reason !== 'unauthorized' || hadScope) broadcastAccountChange(reason === 'logout');
}

export function clearAllSwrCache(): void {
  clearSwrScope('public');
  clearSwrScope('private');
}

// The originating tab owns the shared-storage purge. Receiving tabs only clear
// resident state, so they cannot delete the new account's freshly written snapshots.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', event => {
    if (event.storageArea && event.storageArea !== getStorage()) return;
    if (event.key !== PRIVATE_SCOPE_STORAGE_KEY && event.key !== ACCOUNT_CHANGE_STORAGE_KEY && event.key !== null) return;
    const nextScope = persistedScope();
    const marker = readAccountChange();
    const scopeChanged = activePrivateScope !== nextScope;
    const markerChanged = marker !== lastAccountChange;
    if (!scopeChanged && !markerChanged && event.key !== null) return;
    activePrivateScope = nextScope;
    lastAccountChange = marker;
    let signedOut = false;
    try { signedOut = markerChanged && nextScope === null && JSON.parse(marker ?? 'null')?.signedOut === true; }
    catch { /* A malformed marker is still an invalidation, not a sign-out. */ }
    invalidatePrivateCaches(true);
    for (const listener of [...remoteAccountListeners]) {
      try { listener(signedOut); } catch { /* Continue notifying other account stores. */ }
    }
    window.dispatchEvent(new Event('motion:account-changed'));
  });
}
