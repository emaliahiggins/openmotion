import { useEffect, useState, type MouseEventHandler, type ReactNode } from "react";
import { Button } from "open-design-ui/button";
import type { Model } from "../../../shared/gateway";
import { useI18n } from "@/shell/i18n";
import { RemixIcon } from "../icons/RemixIcons";
import { useNearViewport } from "../hooks/useNearViewport";
import { useExplorePosterSeen } from "./exploreReturn";
import { TemplatePoster } from "./TemplateGalleryCard";
import { CoverPlaceholder } from "../components/ui/CoverPlaceholder";
import { Skeleton } from "../components/ui/Skeleton";
import { FABLE_5_2_HUB_ID } from "./modelHubMeta";
import type { ModelStory } from "./exploreModelStories";
import { supportsScene, type StudioDestination } from "./creativeStudios";

export function StoryCard({
  title,
  label,
  description,
  poster,
  position,
  credit,
  creditUrl,
  onClick,
  disabled,
  brandedFallback = true,
  deferPoster = false,
}: {
  title: string;
  label?: string;
  description?: string;
  poster: string;
  position?: string;
  credit?: string;
  creditUrl?: string;
  onClick: MouseEventHandler<HTMLButtonElement>;
  disabled?: boolean;
  brandedFallback?: boolean;
  deferPoster?: boolean;
}) {
  const { t } = useI18n();
  const [tile, setTile] = useState<HTMLElement | null>(null);
  const seen = useExplorePosterSeen(poster);
  const [posterRequested, setPosterRequested] = useState(seen);
  const inView = useNearViewport(tile, deferPoster && !posterRequested, { rootMargin: "0px" });
  useEffect(() => {
    if (inView) setPosterRequested(true);
  }, [inView]);
  const posterUrl = !deferPoster || inView || posterRequested ? poster : undefined;
  return (
    <article className="om-story-item" ref={deferPoster ? setTile : undefined}>
      <Button
        type="button"
        variant="ghost"
        className="om-scene-tile om-story-card h-auto whitespace-normal font-normal items-stretch justify-normal enabled:hover:bg-transparent enabled:active:scale-100"
        onClick={onClick}
        disabled={disabled}
      >
        <span className="om-scene-tile-art" style={{ objectPosition: position }}>
          <TemplatePoster
            key={poster}
            template={{ title: t(title), posterUrl }}
            brandedFallback={brandedFallback}
          />
        </span>
        {label && <span className="om-feed-card-label">{label}</span>}
        <strong>
          <span>{t(title)}</span>
          <RemixIcon name="arrow-right-up-line" size={16} />
        </strong>
        {description && <span className="om-feed-card-description">{t(description)}</span>}
      </Button>
      {credit && (
        <small className="om-story-credit">
          {creditUrl ? (
            <a
              className="om-text-link"
              data-quiet
              href={creditUrl}
              target="_blank"
              rel="noreferrer"
            >
              {credit}
            </a>
          ) : (
            credit
          )}
        </small>
      )}
    </article>
  );
}

export function ModelStoryGallery({
  story,
  models,
  loading,
  exact,
  onNavigate,
  brandedFallback = false,
  showLabels = true,
}: {
  story: ModelStory;
  models: Model[];
  loading?: boolean;
  exact?: boolean;
  brandedFallback?: boolean;
  showLabels?: boolean;
  onNavigate: (target: StudioDestination, prompt: string) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="om-story-gallery" aria-busy={Boolean(loading)}>
      {story.cases.map(({ destination, example }) => {
        const model = models.find((item) => supportsScene(item, destination.scene));
        if (exact && !model) return null;
        const action = !loading && !model ? "Choose a model" : destination.scene.label;
        return (
          <StoryCard
            key={example.title}
            {...example}
            label={showLabels ? t(destination.studio.title) + " · " + t(action) : undefined}
            position={example.posterPosition}
            description={example.prompt}
            disabled={loading}
            brandedFallback={brandedFallback}
            onClick={() =>
              onNavigate({ ...destination, model: model?.id ?? null }, t(example.prompt))
            }
          />
        );
      })}
    </div>
  );
}

export function ExploreFableLayout({
  cards = [],
  onOpen,
  status = "ready",
}: {
  cards?: ReactNode[];
  onOpen?: () => void;
  status?: "loading" | "ready" | "empty" | "error";
}) {
  const { t } = useI18n();
  return (
    <section
      className="om-card om-claude-stories om-fable-explore"
      data-variant="explore"
      data-collection={FABLE_5_2_HUB_ID}
      data-fable-status={status}
      aria-labelledby="fable-spotlight-heading-explore"
      aria-busy={status === "loading"}
    >
      <div className="om-claude-intro">
        <span className="om-feed-card-label">
          <RemixIcon name="sparkling-line" size={16} />
          {t("New model showcase")} · Claude Fable 5.2
        </span>
        <div className="om-discovery-heading">
          <h2 id="fable-spotlight-heading-explore" tabIndex={-1}>
            {t("Fable 5.2 Game Showcase")}
          </h2>
        </div>
        <p className="om-muted">
          {t("Turn one prompt into a playable 3D or web game — play live or remix in one click.")}
        </p>
        <Button
          type="button"
          variant="primary"
          className="om-button h-auto shrink-0"
          data-primary
          disabled={!onOpen}
          onClick={onOpen}
        >
          <span>{t("Explore collection")}</span>
          <RemixIcon name="arrow-right-line" size={16} className="shrink-0" />
        </Button>
      </div>
      {[0, 1].map(
        (index) =>
          cards[index] ?? (
            <article
              key={index}
              className="om-story-item"
              aria-hidden={status === "loading" || undefined}
            >
              <div className="om-scene-tile om-story-card om-fable-card-placeholder">
                <span className="om-scene-tile-art">
                  {status === "loading" ? (
                    <CoverPlaceholder fill />
                  ) : (
                    <span
                      className="om-fable-unavailable"
                      role={index === cards.length ? "status" : undefined}
                    >
                      {status === "error"
                        ? t("Unavailable") + " · " + t("Reload")
                        : t("Unavailable")}
                    </span>
                  )}
                </span>
                {status === "loading" && (
                  <>
                    <Skeleton animated={false} />
                    <Skeleton animated={false} />
                    <Skeleton animated={false} />
                  </>
                )}
              </div>
            </article>
          ),
      )}
    </section>
  );
}
