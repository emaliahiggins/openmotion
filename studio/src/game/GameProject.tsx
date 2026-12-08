import { studioApiFetch } from "../utils/studioApiFetch";
import { Button } from "open-design-ui/button";
import { IconButton } from "open-design-ui/icon-button";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { gameCatalogGenre, type GameCard } from "../../../shared/game-contract";
import { useI18n } from "@/shell/i18n";
import { RemixIcon } from "../icons/RemixIcons";
import { copyTextToClipboard } from "../utils/clipboard";
import {
  coverUrl,
  gameApi,
  gameSource,
  catalogGenreLabels,
  canRemixGame,
  isCrossOriginPlayableUrl,
  isLocalOnly,
  isTopEarningGame,
  settingLabels,
  styleLabels,
  playableUrl,
  rememberInstruction,
  storedInstruction,
  type GameCardWithMeta,
} from "./gameCatalog";
import {
  reportGameActionResult,
  reportGameDetailRemixClick,
  reportGameDetailView,
} from "./gameTracking";
import { localized, pending, statusLabels, useGameTitle } from "./gameDisplay";

export function GameProject({
  game,
  playOrigin,
  requireIsolatedPlay,
  onRetryPlayOrigin,
  cloudHostedGames,
  offline,
  suspendPreview,
  onClose,
  onRemix,
  onChange,
  notify,
}: {
  game: GameCardWithMeta;
  playOrigin: string | null | undefined;
  requireIsolatedPlay?: boolean;
  onRetryPlayOrigin?: () => void;
  cloudHostedGames: boolean;
  offline: boolean;
  suspendPreview?: boolean;
  onClose: () => void;
  onRemix: () => void;
  onChange: (game: GameCardWithMeta) => void;
  notify: (message: string, tone: "info" | "error") => void;
}) {
  const { t, locale } = useI18n();
  const [view, setView] = useState<"preview" | "code">("preview");
  const [url, setUrl] = useState<string | null>(null);
  const [source, setSource] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const frame = useRef<HTMLIFrameElement>(null),
    close = useRef<HTMLButtonElement>(null),
    stage = useRef<HTMLDivElement>(null);
  const reportedPlayNavKey = useRef<string | null>(null);
  const reportedPlayReadyKey = useRef<string | null>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const gameTitle = useGameTitle();
  const mine = game.source === "mine";
  const playable = !pending(game) && game.status !== "failed";
  const missingPlayOrigin =
    requireIsolatedPlay && game.source === "template" && playOrigin === null;
  const hasCode = cloudHostedGames && playable && !game.external;
  const status = mine ? statusLabels[game.status] : undefined;

  const reportDetailView = useEffectEvent(() => reportGameDetailView(game));
  useEffect(() => {
    reportDetailView();
  }, [game.id]);

  const reportReady = useEffectEvent(() =>
    reportGameActionResult({ action: "play", outcome: "success", game }),
  );
  const reportLoadFailure = useEffectEvent(() => {
    reportGameActionResult({ action: "play", outcome: "failure", game });
    notify(t("This game could not be loaded."), "error");
  });

  // Gate cross-origin play success on a verified ready signal from the exact iframe window and origin.
  useEffect(() => {
    if (!url || url.startsWith("blob:")) return;
    let expectedOrigin: string;
    try {
      expectedOrigin = new URL(url, location.href).origin;
    } catch {
      // fail-open: malformed previews cannot send a ready message.
      return;
    }
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== expectedOrigin) return;
      if (!frame.current?.contentWindow || event.source !== frame.current.contentWindow) return;
      const data = event.data as { type?: unknown } | null;
      if (!data || typeof data !== "object" || data.type !== "openmotion:game-ready") return;
      const key = `${game.id}:${reload}`;
      if (reportedPlayReadyKey.current === key) return;
      reportedPlayReadyKey.current = key;
      reportReady();
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [game.id, reload, url]);

  const loadPlayable = useEffectEvent(() => playableUrl(game, playOrigin, requireIsolatedPlay));
  const { id, playUrl, multiplayer, external } = game;
  useEffect(() => {
    if (!playable) {
      setUrl(null);
      return;
    }
    let revoked: string | null = null,
      cancelled = false;
    const withRoom = (value: string | null) => {
      if (!value || !multiplayer || value.startsWith("blob:") || external) return value;
      const target = new URL(value, location.href);
      if (!target.searchParams.has("room"))
        target.searchParams.set("room", "play-" + Math.random().toString(36).slice(2, 8));
      return target.origin === location.origin ? target.pathname + target.search : target.href;
    };
    void loadPlayable()
      .then(withRoom)
      .then((next) => {
        if (cancelled) {
          if (next?.startsWith("blob:")) URL.revokeObjectURL(next);
          return;
        }
        if (next?.startsWith("blob:")) revoked = next;
        setUrl(next);
      })
      .catch(() => {
        if (!cancelled) reportLoadFailure();
      });
    return () => {
      cancelled = true;
      if (revoked) URL.revokeObjectURL(revoked);
    };
  }, [id, playUrl, playOrigin, playable, reload, multiplayer, external, requireIsolatedPlay]);

  const recordPlay = useEffectEvent(() => {
    void gameApi
      .play(id)
      .then(onChange)
      .catch(() => {
        // fail-open: gameplay continues when the play counter is unavailable.
      });
  });
  useEffect(() => {
    if (cloudHostedGames && playable && !offline && !external) recordPlay();
  }, [cloudHostedGames, id, playable, offline, external]);

  const readSource = useEffectEvent(() => gameSource(game));
  useEffect(() => {
    if (!hasCode || view !== "code" || !playable || source !== null) return;
    let live = true;
    void readSource()
      .then((text) => {
        if (live) setSource(text);
      })
      .catch(() => {
        if (live) setSource("");
      });
    return () => {
      live = false;
    };
  }, [hasCode, view, playable, source, reload]);

  const closeProject = useEffectEvent(onClose);
  useEffect(() => {
    close.current?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape" && document.activeElement !== frame.current) closeProject();
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);

  const act = (request: () => Promise<GameCard>) =>
    offline
      ? notify(t("Start the local game service to save reactions."), "info")
      : void request()
          .then(onChange)
          .catch(() => notify(t("Could not save. Try again."), "error"));

  const directPlayHref = url
    ? url.startsWith("blob:")
      ? url
      : new URL(url, location.href).href
    : null;
  const share = async () => {
    if (!directPlayHref || directPlayHref.startsWith("blob:")) {
      notify(
        t("This game has no shareable link yet. Publishing to the web is not available."),
        "info",
      );
      return;
    }
    const ok = await copyTextToClipboard(directPlayHref);
    reportGameActionResult({ action: "share_link", outcome: ok ? "success" : "failure", game });
    if (ok) {
      notify(
        isLocalOnly(directPlayHref)
          ? t(
              "Link copied. It only opens on this computer; publishing to the web is not available yet.",
            )
          : t("Game link copied."),
        "info",
      );
    } else {
      notify(t("Could not copy the link."), "error");
    }
  };

  const iframeSandbox =
    game.external || isCrossOriginPlayableUrl(url)
      ? "allow-scripts allow-same-origin allow-pointer-lock allow-popups allow-forms"
      : "allow-scripts allow-pointer-lock allow-forms";

  return (
    <div
      className="om-game-project"
      role="dialog"
      aria-modal="true"
      aria-label={game.title}
      data-testid="game-detail-dialog"
    >
      <header className="om-game-project-top">
        <IconButton
          ref={close}
          variant="ghost"
          className="motion-icon-button"
          aria-label={t("Back to the game market")}
          onClick={onClose}
          icon={<RemixIcon name="arrow-left-line" size={18} />}
        />
        <h1 className="om-subtitle">{gameTitle(game)}</h1>
        {isTopEarningGame(game) && (
          <span className="om-game-tag-pill">
            <RemixIcon name="sparkling-fill" size={13} />
            {t("Top Earning")}
          </span>
        )}
      </header>
      <aside className="om-game-project-side">
        <div className="om-game-project-body">
          {status && (
            <p className="om-game-status-line" data-tone={game.status}>
              {game.status === "building" && <RemixIcon name="loader-4-line" size={14} />}
              {t(status)}
            </p>
          )}
          {(gameTitle(game) === game.title || game.i18n?.[locale]?.title) && (
            <p>{localized(game, "description", locale)}</p>
          )}
          <dl className="om-game-facts">
            <div>
              <dt>{t("Genre")}</dt>
              <dd>{t(catalogGenreLabels[gameCatalogGenre(game)])}</dd>
            </div>
            {game.style && (
              <div>
                <dt>{t("Style")}</dt>
                <dd>{t(styleLabels[game.style] ?? game.style)}</dd>
              </div>
            )}
            {game.setting && (
              <div>
                <dt>{t("Setting")}</dt>
                <dd>{t(settingLabels[game.setting] ?? game.setting)}</dd>
              </div>
            )}
            <div>
              <dt>{t("Players")}</dt>
              <dd>
                {game.multiplayer
                  ? t("{count} players", { count: game.maxPlayers })
                  : t("Single player")}
              </dd>
            </div>
            {game.controls && (
              <div>
                <dt>{t("Controls")}</dt>
                <dd>{localized(game, "controls", locale)}</dd>
              </div>
            )}
          </dl>
        </div>
        {/* Single consolidated Remix / Share footer (zero duplicate buttons). Social reactions gated behind cloudHostedGames. */}
        {playable && !mine && (
          <footer className="om-game-actions" role="toolbar" aria-label={t("Game actions")}>
            {canRemixGame(game) && (
              <Button
                variant="ghost"
                className="om-button h-auto"
                data-primary
                data-testid="game-detail-remix-btn"
                onClick={() => {
                  reportGameDetailRemixClick(game);
                  onRemix();
                }}
              >
                <RemixIcon name="add-line" size={16} />
                {t("Make one like this")}
              </Button>
            )}
            {cloudHostedGames && !game.external && (
              <>
                <IconButton
                  variant="ghost"
                  className="motion-icon-button"
                  aria-pressed={game.favorite}
                  aria-label={game.favorite ? t("Remove from favorites") : t("Add to favorites")}
                  onClick={() => act(() => gameApi.favorite(game.id, !game.favorite))}
                  icon={
                    <RemixIcon name={game.favorite ? "bookmark-fill" : "bookmark-line"} size={17} />
                  }
                />
                <IconButton
                  variant="ghost"
                  className="motion-icon-button"
                  aria-pressed={game.reaction === 1}
                  aria-label={t("Like")}
                  onClick={() => act(() => gameApi.react(game.id, game.reaction === 1 ? 0 : 1))}
                  icon={
                    <RemixIcon
                      name={game.reaction === 1 ? "thumb-up-fill" : "thumb-up-line"}
                      size={17}
                    />
                  }
                />
                <IconButton
                  variant="ghost"
                  className="motion-icon-button"
                  aria-pressed={game.reaction === -1}
                  aria-label={t("Dislike")}
                  onClick={() => act(() => gameApi.react(game.id, game.reaction === -1 ? 0 : -1))}
                  icon={
                    <RemixIcon
                      name={game.reaction === -1 ? "thumb-down-fill" : "thumb-down-line"}
                      size={17}
                    />
                  }
                />
              </>
            )}
            <IconButton
              variant="ghost"
              className="motion-icon-button"
              data-testid="game-detail-share-btn"
              aria-label={t("Copy link")}
              onClick={() => void share()}
              icon={<RemixIcon name="share-forward-line" size={17} />}
            />
            {game.external && (
              <a
                className="om-button h-auto om-game-external-credit"
                href={game.external.postUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                <RemixIcon name="external-link-line" size={15} />
                <span>
                  {t("Made by {author} · {model}", {
                    author: game.external.author,
                    model: game.external.model,
                  })}
                </span>
              </a>
            )}
          </footer>
        )}
      </aside>

      <section className="om-game-preview" aria-label={t("Preview")}>
        <header>
          {hasCode ? (
            <div className="om-segmented" role="tablist">
              <Button
                variant="plain"
                role="tab"
                className="om-nav-item"
                aria-selected={view === "preview"}
                onClick={() => setView("preview")}
              >
                <RemixIcon name="play-fill" size={15} />
                {t("Preview")}
              </Button>
              {hasCode && (
                <Button
                  variant="plain"
                  role="tab"
                  className="om-nav-item"
                  aria-selected={view === "code"}
                  onClick={() => setView("code")}
                >
                  <RemixIcon name="code-s-slash-line" size={15} />
                  {t("Code")}
                </Button>
              )}
            </div>
          ) : (
            <span />
          )}
          <span className="om-game-preview-tools">
            <IconButton
              variant="ghost"
              className="motion-icon-button"
              aria-label={t("Reload game")}
              disabled={!playable}
              onClick={() => {
                if (missingPlayOrigin) onRetryPlayOrigin?.();
                setSource(null);
                setReload((value) => value + 1);
              }}
              icon={<RemixIcon name="refresh-line" size={17} />}
            />
            <IconButton
              variant="ghost"
              className="motion-icon-button"
              aria-label={t("Full screen")}
              disabled={!url}
              onClick={() =>
                void (view === "preview" ? frame.current : stage.current)?.requestFullscreen?.()
              }
              icon={<RemixIcon name="fullscreen-line" size={17} />}
            />
            {directPlayHref && (
              <a
                className="om-button h-auto om-game-mobile-play-link"
                data-testid="game-detail-open-playable-link"
                href={directPlayHref}
                target="_blank"
                rel="noopener noreferrer"
              >
                <RemixIcon name="external-link-line" size={15} />
                {t("Open in new window")}
              </a>
            )}
          </span>
        </header>
        <div
          ref={stage}
          className="om-game-stage"
          data-orientation={
            game.orientation === "portrait" && playable && view === "preview"
              ? "portrait"
              : undefined
          }
        >
          {!playable && game.status !== "building" ? (
            <GameHandoff game={game} notify={notify} />
          ) : !playable ? (
            <div className="om-game-waiting">
              <RemixIcon name="loader-4-line" size={28} />
              <strong>{t("Agent is running…")}</strong>
              <span className="om-muted">{t("The game will load here when it is ready.")}</span>
            </div>
          ) : view === "code" ? (
            <pre className="om-game-code" tabIndex={0}>
              {source ?? t("Loading game…")}
            </pre>
          ) : game.external && !game.external.embeddable ? (
            <div className="om-game-external">
              {coverUrl(game) && <img src={coverUrl(game)!} alt="" />}
              <div>
                <strong>{t("This game only runs on the creator’s site.")}</strong>
                {directPlayHref && (
                  <a
                    className="om-button h-auto om-game-mobile-play-link"
                    data-primary
                    href={directPlayHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() =>
                      reportGameActionResult({ action: "play", outcome: "unknown", game })
                    }
                  >
                    <RemixIcon name="external-link-line" size={15} />
                    {t("Play on the creator’s page")}
                  </a>
                )}
              </div>
            </div>
          ) : url ? (
            <>
              {suspendPreview && (
                <div
                  className="om-game-external"
                  data-testid="game-stage-suspended"
                  aria-hidden="true"
                >
                  {coverUrl(game) && <img src={coverUrl(game)!} alt="" />}
                </div>
              )}
              <iframe
                key={reload}
                ref={frame}
                src={url}
                title={game.title}
                sandbox={iframeSandbox}
                allow="fullscreen; gamepad; autoplay; clipboard-write"
                hidden={suspendPreview}
                aria-hidden={suspendPreview || undefined}
                data-suspended={suspendPreview ? "true" : undefined}
                onLoad={() => {
                  const key = `${game.id}:${reload}`;
                  if (reportedPlayNavKey.current === key) return;
                  reportedPlayNavKey.current = key;
                  if (url.startsWith("blob:")) {
                    reportedPlayReadyKey.current = key;
                    reportGameActionResult({ action: "play", outcome: "success", game });
                    return;
                  }
                  if (isCrossOriginPlayableUrl(url)) {
                    if (reportedPlayReadyKey.current === key) return;
                    // Cross-origin iframe load fires even on HTTP 404/500 error pages; record navigation
                    // as 'unknown' and reserve 'success' for a verified game-ready postMessage signal.
                    reportGameActionResult({ action: "play", outcome: "unknown", game });
                    return;
                  }
                  // Same-origin playable URLs can verify HTTP status without CORS noise.
                  void (async () => {
                    try {
                      let res = await studioApiFetch(url, {
                        method: "HEAD",
                        credentials: "same-origin",
                      });
                      if (res.status === 405) {
                        res = await studioApiFetch(url, {
                          method: "GET",
                          credentials: "same-origin",
                        });
                        void res.body?.cancel?.();
                      }
                      if (!mountedRef.current || reportedPlayNavKey.current !== key) return;
                      if (res.ok) {
                        if (reportedPlayReadyKey.current === key) return;
                        reportedPlayReadyKey.current = key;
                        reportGameActionResult({ action: "play", outcome: "success", game });
                      } else {
                        reportGameActionResult({ action: "play", outcome: "failure", game });
                      }
                    } catch {
                      if (!mountedRef.current || reportedPlayNavKey.current !== key) return;
                      reportGameActionResult({ action: "play", outcome: "failure", game });
                    }
                  })();
                }}
              />
            </>
          ) : (
            <span className="om-muted">
              {t(missingPlayOrigin ? "This game could not be loaded." : "Loading game…")}
            </span>
          )}
        </div>
      </section>
    </div>
  );
}

/** Spreads portrait games through the list (one after every two landscape games) so the waterfall mixes both shapes. */
function GameHandoff({
  game,
  notify,
}: {
  game: GameCardWithMeta;
  notify: (message: string, tone: "info" | "error") => void;
}) {
  const { t } = useI18n();
  const [instruction, setInstruction] = useState<string | null>(() => storedInstruction(game.id));
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    let live = true;
    void gameApi
      .handoff(game.id)
      .then((handoff) => {
        if (!live) return;
        setInstruction(handoff.agentInstruction);
        rememberInstruction(game.id, handoff.agentInstruction);
      })
      .catch(() => {
        // fail-open: the player can still open without a cached Agent instruction.
      });
    return () => {
      live = false;
    };
  }, [game.id]);
  const copy = async () => {
    if (!instruction) return;
    if (await copyTextToClipboard(instruction)) {
      setCopied(true);
      notify(t("Instruction copied"), "info");
    } else notify(t("Could not copy. Select the instruction and copy it."), "error");
  };
  const stopped = game.status === "failed";
  return (
    <div className="om-game-handoff" data-tone={game.status}>
      <RemixIcon name={stopped ? "error-warning-line" : "robot-line"} size={26} />
      <strong>
        {stopped
          ? t("The Agent stopped before finishing this game.")
          : t("Hand this game to your Agent")}
      </strong>
      <ol className="om-game-handoff-steps">
        <li>{t("Open Codex, Claude Code or another Agent connected to OpenMotion MCP.")}</li>
        <li>{t("Send the instruction below. It names this game, the brief and the steps.")}</li>
        <li>
          {t(
            "This page shows “Agent is running” once the Agent starts, and the game when it is ready.",
          )}
        </li>
      </ol>
      <div className="om-game-handoff-actions">
        <Button
          variant="ghost"
          className="om-button h-auto"
          data-primary
          disabled={!instruction}
          onClick={() => void copy()}
        >
          <RemixIcon name={copied ? "check-line" : "file-copy-line"} size={15} />
          {copied ? t("Instruction copied") : t("Copy instruction")}
        </Button>
        <a
          className="om-button om-game-handoff-link"
          title={t(
            "Needs the Codex desktop app. Opens a new chat with the instruction filled in; press send yourself.",
          )}
          aria-disabled={!instruction || undefined}
          href={instruction ? `codex://new?prompt=${encodeURIComponent(instruction)}` : undefined}
        >
          <RemixIcon name="external-link-line" size={15} />
          {t("Open in Codex")}
        </a>
      </div>
      <pre className="om-game-handoff-text" tabIndex={0} aria-label={t("Agent instruction")}>
        {instruction ?? t("Loading instruction…")}
      </pre>
    </div>
  );
}
