// @vitest-environment-options {"settings":{"disableIframePageLoading":true}}
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { createFakeHost } from "@opendesignai/contracts/testing";
import { ShellProvider } from "@opendesignai/shell-sdk/react";
import { gameCatalogPath } from "../../../shared/game-contract";
import { MOTION_RUNTIME_CONFIG_ROUTE } from "../../../shared/spa-routes";
import { I18nProvider } from "@/shell/i18n";
import template from "../../../templates/games/sort-stack/game.json";
import { loadGameStudio } from "../game";
import { connectHostRuntime } from "./hostRuntime";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const titleHost = createFakeHost({ product: "motion" });

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

it.each(["descriptor", "older catalog", "same host"] as const)(
  "handles the %s origin on a mounted cloud game deep link",
  async (source) => {
    const { default: GameStudio } = await loadGameStudio();
    const descriptor = Promise.withResolvers<Response>();
    const catalog = Promise.withResolvers<Response>();
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        if (String(input) === MOTION_RUNTIME_CONFIG_ROUTE) return descriptor.promise;
        if (String(input) === gameCatalogPath) return catalog.promise;
        return Promise.resolve(Response.json({}, { status: 404 }));
      }),
    );
    const { env } = titleHost.context();
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const disconnectRuntime = connectHostRuntime({ ...env, features: { diskless: true } }, true);
    try {
      await act(async () => {
        root.render(
          <ShellProvider context={titleHost.context()}>
            <I18nProvider initialLocale="en">
              <div data-motion-studio="">
                <GameStudio requestedGameId={template.id} />
              </div>
            </I18nProvider>
          </ShellProvider>,
        );
      });
      await flush();
      expect(document.querySelector('[data-testid="game-detail-dialog"]')).not.toBeNull();
      expect(document.querySelector(".om-game-stage iframe")).toBeNull();

      const origin = "https://play.example.test";
      descriptor.resolve(
        Response.json({
          gamePlayOrigin:
            source === "descriptor" ? origin : source === "same host" ? location.origin : undefined,
        }),
      );
      if (source !== "descriptor") {
        catalog.resolve(
          Response.json({
            games: [
              { ...template, source: "template", playUrl: `/game-media/${template.id}/index.html` },
            ],
            playOrigin: source === "older catalog" ? origin : location.origin,
          }),
        );
      }
      await flush();
      expect(document.querySelector<HTMLIFrameElement>(".om-game-stage iframe")?.src).toBe(
        source === "same host" ? undefined : `${origin}/games/${template.id}/index.html`,
      );
      if (source === "same host") {
        expect(document.querySelector(".om-game-stage")?.textContent).toContain(
          "This game could not be loaded.",
        );
      }
    } finally {
      catalog.resolve(Response.json({ games: [] }));
      await act(async () => root.unmount());
      host.remove();
      history.replaceState(null, "", "/");
      disconnectRuntime();
      vi.unstubAllGlobals();
    }
  },
  20_000,
);
