import { lazy, Suspense, type ComponentProps, type ComponentType } from "react";
import { ErrorNotice } from "../components/ui/ErrorNotice";

function ExploreSectionLoadError() {
  return (
    <ErrorNotice
      compact
      message="Something went wrong"
      action={{ label: "Reload page", run: () => window.location.reload() }}
    />
  );
}

function lazyExploreSection<Props extends object>(
  load: () => Promise<{ default: ComponentType<Props> }>,
) {
  return lazy(() => load().catch(() => ({ default: ExploreSectionLoadError })));
}

const LazyExploreDesignSection = lazyExploreSection(() =>
  import("../design/scenes/ExploreDesignSection").then(({ ExploreDesignSection }) => ({
    default: ExploreDesignSection,
  })),
);
const LazyScenarioHighlights = lazyExploreSection(() =>
  import("./ScenarioHighlights").then(({ ScenarioHighlights }) => ({
    default: ScenarioHighlights,
  })),
);

export function ExploreDesignSection(props: ComponentProps<typeof LazyExploreDesignSection>) {
  return (
    <Suspense fallback={null}>
      <LazyExploreDesignSection {...props} />
    </Suspense>
  );
}

export function ScenarioHighlights(props: ComponentProps<typeof LazyScenarioHighlights>) {
  return (
    <Suspense fallback={null}>
      <LazyScenarioHighlights {...props} />
    </Suspense>
  );
}
