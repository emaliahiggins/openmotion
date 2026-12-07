import assert from "node:assert/strict";
import { test } from "node:test";
import { gameMediaPath, gameTemplatePath } from "../../shared/game-contract.ts";

test("keeps production catalog media reachable through the Motion gateway", () => {
  const legacy = new URL("https://studio.example.test/api/games/community%2Fexample");
  const mounted = new URL("https://studio.example.test/motion-api/games/community%2Fexample");
  const suffix = "/play/cover.webp?version=1#preview";
  const legacyPath = legacy.pathname + suffix;
  const mountedPath = mounted.pathname + suffix;

  assert.equal(gameTemplatePath("community/example"), mounted.pathname);
  assert.equal(gameMediaPath(legacyPath), mountedPath);
  assert.equal(gameMediaPath(mountedPath), mountedPath);
  assert.equal(
    gameMediaPath("https://play.example.test/api/games/example/play/"),
    "https://play.example.test/api/games/example/play/",
  );
  const unrelated = new URL("https://studio.example.test/api/games-extra/cover.webp").pathname;
  assert.equal(gameMediaPath(unrelated), unrelated);
});
