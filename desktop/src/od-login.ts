import { sanitizeAuthReturnPath } from "./auth-handoff.ts";

// A canceled probe must not start a browser after its owner changes.
export function createOdLoginStartGate<T>() {
  let pending: { owner: object | null; promise: Promise<T> } | undefined;
  return {
    start(owner: object | null, begin: (isCurrent: () => boolean) => Promise<T>): Promise<T> {
      if (pending?.owner === owner) return pending.promise;
      const ticket: { owner: object | null; promise: Promise<T> } = {
        owner,
        promise: Promise.resolve().then(() => begin(() => pending === ticket)),
      };
      pending = ticket;
      const clear = () => {
        if (pending === ticket) pending = undefined;
      };
      void ticket.promise.then(clear, clear);
      return ticket.promise;
    },
    cancel(): boolean {
      const wasPending = pending !== undefined;
      pending = undefined;
      return wasPending;
    },
  };
}

export function shouldRetainOdDocumentAfterLogin(
  currentUrl: string,
  studioOrigin: string,
  returnPath?: string,
): boolean {
  const current = URL.parse(currentUrl);
  if (!current || current.origin !== studioOrigin || !sanitizeAuthReturnPath(current.pathname))
    return false;
  return (
    returnPath === undefined ||
    (sanitizeAuthReturnPath(returnPath) !== undefined &&
      URL.parse(returnPath, studioOrigin)?.href === current.href)
  );
}
