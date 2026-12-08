import { Suspense, type ComponentProps } from "react";
import { lazyWithChunkReload } from "../utils/chunkReload";

const LazyExploreDesignSection = lazyWithChunkReload(() =>
  import("../design/scenes/ExploreDesignSection").then(({ ExploreDesignSection }) => ({
    default: ExploreDesignSection,
  })),
);
const LazyScenarioHighlights = lazyWithChunkReload(() =>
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
