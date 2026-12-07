// Desensitized global and regional gameplay trend signals for the Leaderboards tab.
//
// Compliance boundary: this module and its bundled JSON snapshot contain ONLY aggregated
// gameplay-mechanic statistics, brand-free generic keywords, OpenGame template IDs, and
// official portal directory links. Third-party commercial game titles, trademarks, store
// descriptions, and copyrighted artwork are never stored or re-hosted here.
// Ported from OpenGame (studio/src/motion/game/gameMarketTrends.ts); the remote snapshot loader is not ported.
import descriptors from "./mechanicDescriptors.json";
import opportunityKeywords from "./opportunityKeywords.json";
import { gamePromptLocale, type PromptLocale } from "./gameClientPrompts";
import { gameGenres, type GameGenre, type GameSetting } from "../../../../shared/game-contract";
import rawSnapshot from "./game-market-trends.json";

const VALID_GAME_GENRES = new Set<string>(gameGenres);

export const MARKET_TREND_REGIONS = ["global", "cn", "us", "jp-kr", "h5"] as const;
export type MarketTrendRegion = (typeof MARKET_TREND_REGIONS)[number];

export type MechanicId =
  | "match-merge"
  | "screw-puzzle"
  | "parking-sort"
  | "roguelike-td"
  | "organizing-unpack"
  | "simulation"
  | "puzzle-casual"
  | "action-arcade"
  | "rpg-idle"
  | "word-trivia"
  | "slg-sim"
  | "stone-gacha";

export interface DesensitizedMechanicTrend {
  mechanicId: MechanicId;
  gameGenre: GameGenre;
  orientation: "portrait" | "landscape";
  heat: number;
  marketHits: number;
  templateCount: number;
  crowdingLevel: "opportunity" | "balanced" | "crowded";
  opportunityScore: number;
  platformCount: number;
  seoKeywords: string[];
  recommendedTemplateIds: string[];
}

export interface MarketTrendsSnapshot {
  schemaVersion: 1;
  generatedAt: string;
  sampleSize: number;
  activeSources: number;
  regionSamples: Record<MarketTrendRegion, number>;
  regions: Record<MarketTrendRegion, DesensitizedMechanicTrend[]>;
  opportunities: DesensitizedMechanicTrend[];
}

export const REGION_LABELS: Record<MarketTrendRegion, string> = {
  global: "All regions",
  cn: "China",
  us: "United States",
  "jp-kr": "Japan & Korea",
  h5: "Global H5",
};

export interface MechanicDescriptor {
  title: string;
  coverKind: { kind: "genre"; key: GameGenre } | { kind: "setting"; key: GameSetting };
  prompts: Record<PromptLocale, string>;
}

/**
 * Display labels, OpenGame-owned cover artwork references, and IP-free original game briefs
 * for each gameplay mechanic on the trend and blue-ocean opportunity boards.
 */
export const MECHANIC_DESCRIPTORS = descriptors as Record<MechanicId, MechanicDescriptor>;

export const bundledMarketTrendsSnapshot: MarketTrendsSnapshot =
  rawSnapshot as MarketTrendsSnapshot;

const trendRegionByLocale: Partial<Record<string, MarketTrendRegion>> = {
  "zh-CN": "cn",
  ja: "jp-kr",
  ko: "jp-kr",
};

export function defaultTrendRegionForLocale(locale: string): MarketTrendRegion {
  return trendRegionByLocale[locale] ?? "global";
}

export function opportunityPromptForLocale(
  mechanicId: MechanicId,
  locale: string,
  seoKeywords: string[],
): string {
  const spec = MECHANIC_DESCRIPTORS[mechanicId];
  const language = gamePromptLocale(locale);
  const base = spec.prompts[language];
  const { prefix, separator } = opportunityKeywords[language];
  return seoKeywords.length ? base + "\n" + prefix + seoKeywords.join(separator) : base;
}

function isKnownMechanic(id: unknown): id is MechanicId {
  return typeof id === "string" && Object.prototype.hasOwnProperty.call(MECHANIC_DESCRIPTORS, id);
}

function normalizeTrendEntry(raw: unknown): DesensitizedMechanicTrend | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Partial<DesensitizedMechanicTrend>;
  if (!isKnownMechanic(item.mechanicId)) return null;
  const descriptor = MECHANIC_DESCRIPTORS[item.mechanicId];
  const fallbackGenre: GameGenre =
    descriptor.coverKind.kind === "genre" ? descriptor.coverKind.key : "casual";
  const gameGenre: GameGenre =
    typeof item.gameGenre === "string" && VALID_GAME_GENRES.has(item.gameGenre)
      ? (item.gameGenre as GameGenre)
      : fallbackGenre;
  const orientation = item.orientation === "landscape" ? "landscape" : "portrait";
  const crowdingLevel =
    item.crowdingLevel === "opportunity" || item.crowdingLevel === "crowded"
      ? item.crowdingLevel
      : "balanced";
  return {
    mechanicId: item.mechanicId,
    gameGenre,
    orientation,
    heat: Number.isFinite(item.heat) ? Number(item.heat) : 50,
    marketHits: Number.isFinite(item.marketHits) ? Number(item.marketHits) : 0,
    templateCount: Number.isFinite(item.templateCount) ? Number(item.templateCount) : 0,
    crowdingLevel,
    opportunityScore: Number.isFinite(item.opportunityScore) ? Number(item.opportunityScore) : 50,
    platformCount: Number.isFinite(item.platformCount) ? Number(item.platformCount) : 1,
    seoKeywords: Array.isArray(item.seoKeywords)
      ? item.seoKeywords.filter((k): k is string => typeof k === "string")
      : [],
    recommendedTemplateIds: Array.isArray(item.recommendedTemplateIds)
      ? item.recommendedTemplateIds.filter((id): id is string => typeof id === "string")
      : [],
  };
}

/**
 * Validate and normalize a trends JSON payload (the shape a future backend snapshot will use); returns null when it is
 * missing or malformed so callers keep the bundled desensitized snapshot. Stage 1 fetches nothing and only bundles it.
 */
export function parseMarketTrendsSnapshot(payload: unknown): MarketTrendsSnapshot | null {
  if (!payload || typeof payload !== "object") return null;
  const candidate = payload as Partial<MarketTrendsSnapshot>;
  if (candidate.schemaVersion !== 1) return null;
  if (!candidate.regions || typeof candidate.regions !== "object") return null;
  if (!candidate.regionSamples || typeof candidate.regionSamples !== "object") return null;
  if (!Array.isArray(candidate.opportunities)) return null;

  const regions = {} as Record<MarketTrendRegion, DesensitizedMechanicTrend[]>;
  const regionSamples = {} as Record<MarketTrendRegion, number>;
  for (const region of MARKET_TREND_REGIONS) {
    const rawList = (candidate.regions as Record<string, unknown>)[region];
    regions[region] = Array.isArray(rawList)
      ? rawList
          .map(normalizeTrendEntry)
          .filter((entry): entry is DesensitizedMechanicTrend => Boolean(entry))
      : [];
    const sample = (candidate.regionSamples as Record<string, unknown>)[region];
    regionSamples[region] = typeof sample === "number" && Number.isFinite(sample) ? sample : 0;
  }
  if (regions.global.length === 0) return null;

  const opportunities = candidate.opportunities
    .map(normalizeTrendEntry)
    .filter((entry): entry is DesensitizedMechanicTrend => Boolean(entry));

  return {
    schemaVersion: 1,
    generatedAt:
      typeof candidate.generatedAt === "string"
        ? candidate.generatedAt
        : bundledMarketTrendsSnapshot.generatedAt,
    sampleSize:
      typeof candidate.sampleSize === "number" && Number.isFinite(candidate.sampleSize)
        ? candidate.sampleSize
        : regionSamples.global,
    activeSources:
      typeof candidate.activeSources === "number" && Number.isFinite(candidate.activeSources)
        ? candidate.activeSources
        : 0,
    regionSamples,
    regions,
    opportunities,
  };
}
