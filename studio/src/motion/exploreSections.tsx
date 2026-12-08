import { lazy, Suspense, type ComponentProps, type ComponentType } from "react";
import { ErrorNotice } from "../components/ui/ErrorNotice";
import { importWithoutReload } from "./runtime/chunkLoadRecovery";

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
  return lazy<ComponentType<Props>>(() =>
    importWithoutReload(load).catch(() => ({ default: ExploreSectionLoadError })),
  );
}

type ExploreDesignProps = ComponentProps<
  typeof import("../design/scenes/ExploreDesignSection").ExploreDesignSection
>;
type ScenarioHighlightsProps = ComponentProps<
  typeof import("./ScenarioHighlights").ScenarioHighlights
>;

const LazyExploreDesignSection = lazyExploreSection<ExploreDesignProps>(() =>
  import("../design/scenes/ExploreDesignSection").then(({ ExploreDesignSection }) => ({
    default: ExploreDesignSection,
  })),
);
const LazyScenarioHighlights = lazyExploreSection<ScenarioHighlightsProps>(() =>
  import("./ScenarioHighlights").then(({ ScenarioHighlights }) => ({
    default: ScenarioHighlights,
  })),
);

export function ExploreDesignSection(props: ExploreDesignProps) {
  return (
    <Suspense fallback={null}>
      <LazyExploreDesignSection {...props} />
    </Suspense>
  );
}

export function ScenarioHighlights(props: ScenarioHighlightsProps) {
  return (
    <Suspense fallback={null}>
      <LazyScenarioHighlights {...props} />
    </Suspense>
  );
}
