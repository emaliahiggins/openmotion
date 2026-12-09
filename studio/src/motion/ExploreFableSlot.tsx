import { Component, Suspense, type ErrorInfo, type ReactNode } from "react";
import { ExploreFableLayout } from "./ModelStoryGallery";
import { loadOptionalModule } from "./runtime/chunkLoadRecovery";
import { recordBrowserDiagnostic } from "./runtime/diagnostics";

export const loadFableSpotlight = () =>
  loadOptionalModule(async () => (await import("../game")).loadExploreFableSpotlight());

class FableSlotBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    recordBrowserDiagnostic("fable_error", error.message, info.componentStack ?? error.stack);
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
