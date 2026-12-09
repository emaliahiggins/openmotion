import { Component, Suspense, type ErrorInfo, type ReactNode } from "react";
import { captureReactBoundaryError } from "@openmotion/observability/browser";
import { ExploreFableLayout } from "./ModelStoryGallery";

class FableSlotBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    captureReactBoundaryError(error, info, "FableSlotBoundary");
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
