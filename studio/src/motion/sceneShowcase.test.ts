import { expect, it } from "vitest";
import { sceneExamples } from "./sceneShowcase";

it("keeps the original bundled media on the scene previews", () => {
  const [lunar] = sceneExamples["video-multi-shot"];
  expect(lunar.poster).toMatch(/\/apollo-11\.jpg(?:\?|$)/);

  const [camera] = sceneExamples["video-camera-control"];
  expect(camera.poster).toMatch(/\/babylon-js\.webp(?:\?|$)/);

  const [soundtrack] = sceneExamples.music;
  expect(soundtrack.audio).toMatch(/\/soundtrack\.m4a(?:\?|$)/);
});
