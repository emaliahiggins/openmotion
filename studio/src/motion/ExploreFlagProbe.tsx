import { useEffect, useState } from "react";
import { useSessionClient } from "./sessionSdk";

const origin = "https://apps-test.powerformer.net";
const nodeId = "motion.platform.flag-probe";
const pollMs = 5_000;
const deadlineMs = 5_000;

function isAllowed(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const { value: enabled, reason, generation, digest } = value as Record<string, unknown>;
  return (
    enabled === true &&
    reason === "STATIC" &&
    typeof generation === "number" &&
    Number.isSafeInteger(generation) &&
    generation > 0 &&
    typeof digest === "string" &&
    digest.length === 64 &&
    /^[a-f0-9]+$/.test(digest)
  );
}

function TestFlagProbe() {
  const session = useSessionClient();
  const [allowedSession, setAllowedSession] = useState<typeof session>();
  useEffect(() => {
    if (!session) return;
    let request: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let disposed = false;

    function cancel() {
      clearTimeout(timer);
      request?.abort();
      request = undefined;
    }

    async function poll() {
      if (disposed || document.visibilityState !== "visible") return;
      const controller = new AbortController();
      request = controller;
      function finish(allowed: boolean) {
        if (request !== controller || disposed) return;
        cancel();
        setAllowedSession(allowed ? session : undefined);
        timer = setTimeout(poll, pollMs);
      }
      timer = setTimeout(() => finish(false), deadlineMs);
      try {
        const response = await fetch(`/__od/features/v1/${nodeId}`, {
          method: "GET",
          credentials: "same-origin",
          mode: "same-origin",
          cache: "no-store",
          redirect: "error",
          signal: controller.signal,
        });
        finish(response.ok && isAllowed(await response.json()));
      } catch {
        finish(false);
      }
    }

    // A session event invalidates both the marker and any in-flight decision.
    // The event payload (including identity) is never read.
    function restart() {
      cancel();
      setAllowedSession(undefined);
      void poll();
    }
    const unsubscribe = session.on("accountChanged", restart);
    document.addEventListener("visibilitychange", restart);
    restart();
    return () => {
      disposed = true;
      cancel();
      unsubscribe();
      document.removeEventListener("visibilitychange", restart);
    };
  }, [session]);

  return session && allowedSession === session ? (
    <span className="om-badge" data-testid="motion-platform-flag-probe" lang="en">
      {nodeId}
    </span>
  ) : null;
}

export function ExploreFlagProbe({ active }: { active: boolean }) {
  return active && window.location.origin === origin ? <TestFlagProbe /> : null;
}
