import { Component, Suspense, type ErrorInfo, type ReactNode } from "react";
import { ExploreFableLayout } from "./ModelStoryGallery";
import { loadOptionalModule } from "./runtime/chunkLoadRecovery";

export const loadFableSpotlight = () =>
  loadOptionalModule(async () => (await import("../game")).loadExploreFableSpotlight());

class FableSlotBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    void loadOptionalModule(() => import("@openmotion/observability/browser"))
      .then(({ captureReactBoundaryError }) =>
        captureReactBoundaryError(error, info, "FableSlotBoundary"),
      )
      .catch(() => {
        // fail-open: Optional diagnostics must not disrupt the contained recovery UI.
      });
  }

  render() {
    return this.state.failed ? <ExploreFableLayout status="error" /> : this.props.children;
  }
}

export function ExploreFableSlot({ children }: { children: ReactNode }) {
  return (
    <FableSlotBoundary>
      <Suspense fallback={<ExploreFableLayout status="loading" />}>{children}</Suspense>
    </FableSlotBoundary>
  );
}
