import { preloadMotionProjectEditor } from "./MotionProjectEditor";
import type { StudioHost } from "./StudioHost";

export function preloadStudioEditor(host: StudioHost | null) {
  preloadMotionProjectEditor();
  void host?.preloadEditorHost?.().catch(() => {
    // fail-open: The actual editor mount retries an unsuccessful warm import.
  });
}
