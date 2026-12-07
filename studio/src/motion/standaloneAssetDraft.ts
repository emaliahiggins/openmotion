import type { AssetDraft } from "./AssetComposer";
import { readPersistedStudioDrafts } from "./AssetsPage.shellBridge";

export const STANDALONE_ASSET_DRAFT_KEY = "assets/standalone";

export function readStandaloneAssetDraft(): AssetDraft | undefined {
  const saved = readPersistedStudioDrafts<AssetDraft>()[STANDALONE_ASSET_DRAFT_KEY];
  if (!saved || typeof saved !== "object") return undefined;
  const hasContent =
    (typeof saved.prompt === "string" && saved.prompt.trim().length > 0) ||
    (Array.isArray(saved.references) && saved.references.length > 0);
  if (!hasContent) return undefined;
  return {
    modality: saved.modality === "video" || saved.modality === "audio" ? saved.modality : "image",
    prompt: typeof saved.prompt === "string" ? saved.prompt : "",
    references: Array.isArray(saved.references) ? saved.references : [],
    ...(saved.relight ? { relight: saved.relight } : {}),
    ...(saved.videoChoices ? { videoChoices: saved.videoChoices } : {}),
    ...(saved.shotPreferences ? { shotPreferences: saved.shotPreferences } : {}),
    ...(saved.preferredModel ? { preferredModel: saved.preferredModel } : {}),
    ...(saved.model ? { model: saved.model } : {}),
    ...(saved.parameters ? { parameters: saved.parameters } : {}),
  };
}
