import { createContext, useCallback, useContext, useLayoutEffect, useState } from "react";
import type { TemplatePage } from "../../../shared/catalog";
import { useAccountSummary } from "./sessionSdk";

type ExploreSnapshot = {
  feedOpened: boolean;
  firstPages: Map<string, TemplatePage>;
  pins: Map<string, HTMLImageElement>;
  visible: string[];
};
type SavedExplore = { key: string; snapshot: ExploreSnapshot; expiresAt: number };
const RETURN_TTL = 5 * 60 * 1000;
let saved: SavedExplore | undefined;
let generation = 0;
let expiry: ReturnType<typeof setTimeout> | undefined;

function entryKey(basePath: string, locale: string) {
  if (location.pathname !== basePath + "/explore" || location.search || location.hash) return;
  const entry =
    window.navigation?.currentEntry?.key ??
    (typeof history.state?.idx === "number"
      ? `${history.state.idx}:${history.state.key ?? "default"}`
      : history.state?.key);
  if (typeof entry !== "string") return;
  return JSON.stringify([basePath, locale, entry]);
}

function visiblePosters(root: HTMLElement) {
  const urls: string[] = [];
  for (const img of root.querySelectorAll<HTMLImageElement>(
    ".om-explore img[data-explore-poster]",
  )) {
    const src = img.getAttribute("src");
    if (!src || !img.complete || !img.naturalWidth || urls.includes(src)) continue;
    const box = img.getBoundingClientRect();
    if (
      !(box.width && box.height) ||
      img.closest('.om-feature-slide[aria-hidden="true"]') !== null ||
      box.bottom <= 0 ||
      box.top >= innerHeight ||
      box.right <= 0 ||
      box.left >= innerWidth
    )
      continue;
    urls.push(src);
    if (urls.length === 16) break;
  }
  return urls;
}

function watchVisiblePosters(root: HTMLElement, snapshot: ExploreSnapshot) {
  const input = new AbortController();
  let frame = 0;
  const capture = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      if (root.isConnected) snapshot.visible = visiblePosters(root);
    });
  };
  for (const event of ["scroll", "load"])
    root.addEventListener(event, capture, { capture: true, passive: true, signal: input.signal });
  window.addEventListener("resize", capture, { signal: input.signal });
  capture();
  return () => {
    input.abort();
    cancelAnimationFrame(frame);
  };
}

function pinPosters(urls: string[]) {
  const pins = new Map<string, HTMLImageElement>();
  for (const src of urls) {
    const pin = new Image();
    pin.src = src;
    pins.set(src, pin);
    void Promise.resolve()
      .then(() => pin.decode())
      .catch(() => pins.delete(src));
  }
  return pins;
}

export function startExploreReturn(basePath: string, root: HTMLElement, locale?: string) {
  const owner = ++generation;
  const previous = saved;
  clearTimeout(expiry);
  saved = undefined;
  let restored: ExploreSnapshot | undefined;
  let current: SavedExplore | undefined;
  let blocked = false;
  const key = locale && entryKey(basePath, locale);
  let candidate =
    previous && previous.key === key && previous.expiresAt > Date.now() ? previous : undefined;
  return {
    prepare: candidate
      ? async (verifyAnonymous: () => Promise<boolean>) => {
          let timeout: ReturnType<typeof setTimeout> | undefined;
          const anonymous = await Promise.race([
            verifyAnonymous(),
            new Promise<boolean>((resolve) => {
              timeout = setTimeout(() => resolve(false), 1000);
            }),
          ]).catch(() => false); // fail-open: An unverified account must use the normal cold path.
          clearTimeout(timeout);
          restored = anonymous ? candidate?.snapshot : undefined;
          candidate = undefined;
        }
      : undefined,
    initial(locale: string) {
      return key && entryKey(basePath, locale) === key ? restored : undefined;
    },
    entryKey: (locale: string) => entryKey(basePath, locale),
    remember(snapshot: ExploreSnapshot, key: string | undefined, anonymous: boolean) {
      current =
        !blocked && anonymous && key && snapshot.feedOpened
          ? { key, snapshot, expiresAt: 0 }
          : undefined;
      const stop = current && watchVisiblePosters(root, snapshot);
      return () => {
        stop?.();
        current = undefined;
      };
    },
    invalidate() {
      blocked = true;
      restored = undefined;
      current = undefined;
    },
    release(anonymous: boolean) {
      if (owner !== generation || !anonymous || !current?.snapshot.firstPages.size || blocked)
        return;
      current.snapshot.pins = pinPosters(current.snapshot.visible);
      saved = { ...current, expiresAt: Date.now() + RETURN_TTL };
      expiry = setTimeout(() => {
        saved = undefined;
      }, RETURN_TTL);
    },
  };
}

export const ExploreReturnContext = createContext<
  ReturnType<typeof startExploreReturn> | undefined
>(undefined);
export const ExplorePosterContext = createContext<Map<string, HTMLImageElement> | undefined>(
  undefined,
);

export function useExploreReturn(active: boolean, locale: string, skipPosterGate: boolean) {
  const scope = useContext(ExploreReturnContext);
  const { account, error } = useAccountSummary({ eager: false });
  const [snapshot] = useState<ExploreSnapshot>(
    () =>
      (!error && account?.state === "signed-out" ? scope?.initial(locale) : undefined) ?? {
        feedOpened: false,
        firstPages: new Map(),
        pins: new Map(),
        visible: [],
      },
  );
  const [feedOpened, setFeedOpened] = useState(snapshot.feedOpened);
  const [posterPainted, setPosterPainted] = useState(snapshot.feedOpened);
  const onFirstPosterPaint = useCallback(() => {
    snapshot.feedOpened = true;
    setPosterPainted(true);
    setFeedOpened(true);
  }, [snapshot]);
  const key = active && !skipPosterGate ? scope?.entryKey(locale) : undefined;
  useLayoutEffect(() => {
    if (error || (account && account.state !== "signed-out")) scope?.invalidate();
    return scope?.remember(snapshot, key, account?.state === "signed-out");
  }, [scope, snapshot, key, account, error, posterPainted]);
  return {
    firstPages: snapshot.firstPages,
    posters: scope ? snapshot.pins : undefined,
    feedOpened,
    setFeedOpened,
    onFirstPosterPaint,
  };
}

export function useExplorePosterSeen(src: string) {
  return useContext(ExplorePosterContext)?.has(src) ?? false;
}

export function useExplorePoster(src?: string) {
  const pins = useContext(ExplorePosterContext);
  const pin = src ? pins?.get(src) : undefined;
  const [loadedSrc, setLoadedSrc] = useState(() =>
    pin?.complete && pin.naturalWidth ? src : undefined,
  );
  const loaded = Boolean(src && loadedSrc === src);
  return {
    loaded,
    warm: Boolean(pin),
    cacheable: pins ? "" : undefined,
    load: () => setLoadedSrc(src),
    error() {
      if (src) pins?.delete(src);
      setLoadedSrc(undefined);
    },
  };
}
