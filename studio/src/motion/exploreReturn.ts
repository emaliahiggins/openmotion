import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState } from "react";
import type { TemplatePage } from "../../../shared/catalog";
import { useAccountSummary } from "./sessionSdk";

type ExploreSnapshot = {
  feedOpened: boolean;
  firstPages: Map<string, TemplatePage>;
  posters: Set<string>;
};
type SavedExplore = { key: string; snapshot: ExploreSnapshot; expiresAt: number };
const RETURN_TTL = 5 * 60 * 1000;
const MAX_POSTERS = 128;
let saved: SavedExplore | undefined;
let generation = 0;

function entryKey(basePath: string, locale: string) {
  if (location.pathname !== basePath + "/explore" || location.search || location.hash) return;
  const entry = window.navigation?.currentEntry?.key ?? history.state?.key;
  if (typeof entry !== "string") return;
  return JSON.stringify([basePath, locale, entry]);
}

export function startExploreReturn(basePath: string, locale?: string) {
  const owner = ++generation;
  const previous = saved;
  saved = undefined;
  let restored: ExploreSnapshot | undefined;
  let current: SavedExplore | undefined;
  let blocked = false;
  let firstKey: string | undefined;
  const key = locale && entryKey(basePath, locale);
  const candidate =
    previous && previous.key === key && previous.expiresAt > Date.now() ? previous : undefined;
  return {
    prepare: candidate
      ? async (verifyAnonymous: () => Promise<boolean>) => {
          let timeout: ReturnType<typeof setTimeout> | undefined;
          try {
            if (
              await Promise.race([
                verifyAnonymous(),
                new Promise<boolean>((resolve) => {
                  timeout = setTimeout(() => resolve(false), 1000);
                }),
              ])
            )
              restored = candidate.snapshot;
          } catch {
            restored = undefined;
          } finally {
            clearTimeout(timeout);
          }
        }
      : undefined,
    initial(locale: string) {
      return key && entryKey(basePath, locale) === key ? restored : undefined;
    },
    entryKey: (locale: string) => entryKey(basePath, locale),
    remember(snapshot: ExploreSnapshot, key: string | undefined, anonymous: boolean) {
      if (key && !firstKey) firstKey = key;
      current =
        !blocked && anonymous && key && key === firstKey && snapshot.feedOpened
          ? { key, snapshot, expiresAt: 0 }
          : undefined;
      return () => {
        current = undefined;
      };
    },
    invalidate() {
      blocked = true;
      restored = undefined;
      current = undefined;
    },
    release(anonymous: boolean) {
      if (owner === generation && anonymous && current?.snapshot.firstPages.size && !blocked)
        saved = { ...current, expiresAt: Date.now() + RETURN_TTL };
    },
  };
}

export const ExploreReturnContext = createContext<
  ReturnType<typeof startExploreReturn> | undefined
>(undefined);
type PosterCache = { seen: Set<string>; ready: Set<string> };
export const ExplorePosterContext = createContext<PosterCache | undefined>(undefined);

export function useExploreReturn(active: boolean, locale: string, skipPosterGate: boolean) {
  const scope = useContext(ExploreReturnContext);
  const { account, error } = useAccountSummary({ eager: false });
  const [snapshot] = useState<ExploreSnapshot>(
    () =>
      scope?.initial(locale) ?? {
        feedOpened: false,
        firstPages: new Map(),
        posters: new Set(),
      },
  );
  const [posters] = useState<PosterCache>(() => ({
    seen: new Set(snapshot.posters),
    ready: snapshot.posters,
  }));
  const [feedOpened, setFeedOpened] = useState(snapshot.feedOpened);
  const onFirstPosterPaint = useCallback(() => {
    snapshot.feedOpened = true;
    setFeedOpened(true);
  }, [snapshot]);
  const key = active && !skipPosterGate ? scope?.entryKey(locale) : undefined;
  useLayoutEffect(() => {
    if (error || (account && account.state !== "signed-out")) scope?.invalidate();
    return scope?.remember(snapshot, key, account?.state === "signed-out");
  }, [scope, snapshot, key, account, error, feedOpened]);
  return {
    firstPages: snapshot.firstPages,
    posters: scope ? posters : undefined,
    feedOpened,
    setFeedOpened,
    onFirstPosterPaint,
  };
}

export function useExplorePosterSeen(src?: string) {
  const posters = useContext(ExplorePosterContext);
  return Boolean(src && posters?.seen.has(src));
}

export function useExplorePoster(src?: string) {
  const posters = useContext(ExplorePosterContext);
  const [seen] = useState(() => (src && posters?.seen.has(src) ? src : undefined));
  const [loadedSrc, setLoadedSrc] = useState<string>();
  const image = useRef<HTMLImageElement>(null);
  const warm = Boolean(src && seen === src);
  useLayoutEffect(() => {
    if (warm && image.current?.complete && image.current.naturalWidth) setLoadedSrc(src);
  }, [src, warm]);
  return {
    loaded: Boolean(src && loadedSrc === src),
    warm,
    ref: warm ? image : undefined,
    load() {
      if (src && posters) {
        posters.ready.delete(src);
        posters.ready.add(src);
        if (posters.ready.size > MAX_POSTERS)
          posters.ready.delete(posters.ready.values().next().value!);
      }
      setLoadedSrc(src);
    },
    error() {
      if (src) {
        posters?.ready.delete(src);
        posters?.seen.delete(src);
      }
      setLoadedSrc(undefined);
    },
  };
}
