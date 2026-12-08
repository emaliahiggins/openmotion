import type { Modality } from "../../../shared/gateway";
import type { AssetReference } from "../../../shared/asset-library";
import type { MotionSkill } from "./skillCatalog";
import skillPrompts from "./skill-prompts.json";
import { skillTechnique } from "./skillTechniques";

export const aspectRatios = ["16:9", "9:16", "1:1"] as const;
export const durations = [5, 10, 15, 30] as const;
type BriefReference = AssetReference & { label: string; modality?: Modality };
export type SkillParameters = {
  subject: string;
  duration: (typeof durations)[number];
  aspect: (typeof aspectRatios)[number];
  style: string;
  reference?: BriefReference;
};

/** Skills that live in OpenMotion's library/skills folder rather than among the plugin's core skills. */
const isLibrarySkill = (skill: MotionSkill) => skill.id.startsWith("openmotion-");

/** The Agent instruction is the product: copy it into Codex, Claude Code or any MCP client. */
/** Localized instruction templates; locales without an entry fall back to English, like template prompts. */
type PromptKey = keyof typeof skillPrompts.en;
const promptText =
  (locale: string) =>
  (key: PromptKey, values: Record<string, string | number> = {}) => {
    const table =
      (skillPrompts as Record<string, Partial<Record<PromptKey, string>>>)[locale] ??
      skillPrompts.en;
    return (table[key] ?? skillPrompts.en[key]).replace(/\{(\w+)\}/g, (_, name: string) =>
      String(values[name] ?? ""),
    );
  };

const defaultSkillParameters: SkillParameters = {
  subject: "",
  duration: 10,
  aspect: "16:9",
  style: "",
};

export function studioSkillDefaults(studioId?: string): SkillParameters {
  return studioId === "shorts"
    ? { ...defaultSkillParameters, aspect: "9:16" }
    : defaultSkillParameters;
}

/** A visual brief for the media model. Agent setup and editing steps belong to the project workflow. */
export function skillShotPrompt(
  skill: MotionSkill,
  parameters: SkillParameters,
  t: (key: string) => string,
) {
  return [
    t("Create one video shot for this brief."),
    t(skill.title),
    parameters.subject.trim() || t(skill.example),
    [t("Aspect ratio"), parameters.aspect, t("Duration"), parameters.duration + "s"].join(" · "),
    parameters.style.trim(),
  ]
    .filter(Boolean)
    .join("\n");
}

function referenceInstruction(reference?: BriefReference) {
  if (!reference) return "";
  return (
    "\n\nopenmotion_assets_use " +
    JSON.stringify({ action: "read", assetId: reference.assetId, versionId: reference.versionId })
  );
}

/** installUrl comes from the running installation (setupGuideUrl), matching template instructions. */
export function skillPrompt(
  skill: MotionSkill,
  parameters: SkillParameters,
  locale: string,
  installUrl: string,
  cloud = false,
  t: (key: string) => string = (key) => key,
) {
  const say = promptText(locale),
    style = parameters.style.trim();
  const values = {
    installUrl,
    id: skill.id,
    name: skill.name,
    repository: skill.repository ?? "",
    license: skill.license,
    output: t(skill.output),
    subject: parameters.subject.trim() || t(skill.example),
    duration: parameters.duration,
    aspect: parameters.aspect,
    style,
    technique: t(skillTechnique(skill.id)),
  };
  return (
    [
      say(cloud ? "introCloud" : "intro", values),
      say(skill.repository ? "borrow" : "own", values),
      say(skill.repository ? "reference" : "ownSource", values),
      "",
      say("brief"),
      say("deliverable", values),
      say("content", values),
      say("format", values),
      ...(style ? [say("style", values)] : []),
      say("technique", values),
      "",
      say("steps"),
      say("step1"),
      say("step2"),
      ...(skill.media ? [say("media")] : []),
      ...(isLibrarySkill(skill)
        ? [
            say(cloud ? "libraryStep3Cloud" : "libraryStep3", values),
            say(skill.generator ? "generatorStep4" : "libraryStep4"),
          ]
        : [say("step3"), say("step4")]),
      say("step5"),
    ].join("\n") + referenceInstruction(parameters.reference)
  );
}

/** A short command for any Agent chat, like a share code: names the skill, the brief and how to install OpenMotion. */
export function skillShortcut(
  skill: MotionSkill,
  parameters: SkillParameters,
  locale: string,
  installUrl: string,
  cloud = false,
) {
  const say = promptText(locale),
    style = parameters.style.trim();
  const base = say(cloud ? "shortcutCloud" : "shortcut", {
    title: skill.title,
    duration: parameters.duration,
    aspect: parameters.aspect,
    subject: parameters.subject.trim() || skill.example,
    style: style ? say("shortcutStyle", { style }) : "",
    repository: skill.repository ?? "OpenMotion",
    installUrl,
  });
  return (
    base +
    (isLibrarySkill(skill) ? say("shortcutLibrary", { id: skill.id }) : "") +
    (skill.generator ? say("shortcutGenerator") : "") +
    referenceInstruction(parameters.reference)
  );
}
