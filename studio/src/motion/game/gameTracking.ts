// OpenGame Stage 1 dedicated Wednesday analytics reporters (PRD S10).
// Every event carries strict OpenGame attribution (`product_surface: 'opengame'`, `studio_id: 'game'`),
// never mixes into OpenMotion/skills funnels, and NEVER transmits raw prompts, custom notes, game titles, or tokens.
import { newTrackingId, searchKeyword, send, slugField } from '../reporting';
import type { GameMcpClientId } from '../mcpClients';

export type OpenGameMcpGuideEntrySource =
  | 'studio_header'
  | 'super_agent_prompt'
  | 'mcp_page'
  | 'empty_state';

export type OpenGameMcpConnectEntrySource =
  | 'studio_header'
  | 'super_agent_prompt'
  | 'mcp_page'
  | 'modal';

export type OpenGameMcpConnectAction = 'copy' | 'copy_and_open' | 'cursor_install';
export type OpenGameRemixAction = 'copy' | 'copy_and_open';
export type OpenGameCopyOutcome = 'success' | 'fallback_manual' | 'failure';
export type OpenGameRemixSource = 'template' | 'community' | 'new_brief';

const OPENGAME_ATTRIBUTION = {
  product_surface: 'opengame',
  studio_id: 'game',
} as const;

/** Event 1 (PRD S10): MCP 引导点击 — standalone MCP guide/modal entry click. */
export function reportOpenGameMcpGuideClick(
  entrySource: OpenGameMcpGuideEntrySource,
  mcpClient?: GameMcpClientId,
): void {
  send('opengame_mcp_guide_click', {
    ...OPENGAME_ATTRIBUTION,
    entry_source: entrySource,
    ...(mcpClient ? { mcp_client: mcpClient } : {}),
  });
}

/** Event 2 (PRD S10): 接入指令复制 — copying/launching a standalone Cloud MCP connection instruction or Cursor HTTP install. */
export function reportOpenGameMcpConnectCopy(params: {
  mcpClient: GameMcpClientId;
  action: OpenGameMcpConnectAction;
  entrySource: OpenGameMcpConnectEntrySource;
  outcome: OpenGameCopyOutcome;
}): void {
  send('opengame_mcp_connect_copy', {
    ...OPENGAME_ATTRIBUTION,
    mcp_client: params.mcpClient,
    action: params.action,
    entry_source: params.entrySource,
    outcome: params.outcome,
  });
}

/** Event 3 (PRD S10): Remix 指令复制 — copying/launching a New Game brief, Official Template Remix, or Community Inspiration instruction. */
export function reportOpenGameRemixPromptCopy(params: {
  gameSource: OpenGameRemixSource;
  mcpClient: GameMcpClientId;
  action: OpenGameRemixAction;
  hasCustomNotes: boolean;
  outcome: OpenGameCopyOutcome;
  templateId?: string | null;
  isTopEarning?: boolean;
  genre?: string | null;
  orientation?: 'landscape' | 'portrait';
  playableAd?: boolean;
}): void {
  send('opengame_remix_prompt_copy', {
    ...OPENGAME_ATTRIBUTION,
    game_source: params.gameSource,
    mcp_client: params.mcpClient,
    action: params.action,
    has_custom_notes: Boolean(params.hasCustomNotes),
    outcome: params.outcome,
    ...slugField('template_id', params.templateId ?? undefined),
    ...(typeof params.isTopEarning === 'boolean' ? { is_top_earning: params.isTopEarning } : {}),
    ...slugField('game_genre', params.genre ?? undefined),
    ...(params.orientation ? { game_orientation: params.orientation } : {}),
    ...(typeof params.playableAd === 'boolean' ? { playable_ad: params.playableAd } : {}),
  });
}

export type GameSurfaceSource = 'template' | 'community' | 'external' | 'mine';
export type GameTrackableCard = {
  id?: string;
  source?: string;
  external?: unknown;
  genre?: string | null;
};

const GAME_ID_CODE_RE = /^[A-Za-z0-9_.-]{1,128}$/;

function gameIdField(id: string | undefined): { game_id?: string } {
  return id && GAME_ID_CODE_RE.test(id) ? { game_id: id } : {};
}

export function resolveGameSurfaceSource(game: Pick<GameTrackableCard, 'source' | 'external'>): GameSurfaceSource {
  if (game.source === 'mine') return 'mine';
  if (game.source === 'community') return 'community';
  if (game.external) return 'external';
  return 'template';
}

/** Market card / fan card click opening a game detail dialog (`#supply` click-through funnel). */
export function reportGameMarketCardClick(game: GameTrackableCard): void {
  send('ui_click', {
    page_name: 'creative_studio',
    area: 'game_market',
    element: 'open_game',
    ...OPENGAME_ATTRIBUTION,
    ...gameIdField(game.id),
    game_source: resolveGameSurfaceSource(game),
    ...slugField('game_genre', game.genre ?? undefined),
  });
}

/** Game detail dialog impression (`#supply` detail view funnel). */
export function reportGameDetailView(game: GameTrackableCard): void {
  send('surface_view', {
    page_name: 'creative_studio',
    area: 'game_detail',
    element: 'detail',
    ...OPENGAME_ATTRIBUTION,
    ...gameIdField(game.id),
    game_source: resolveGameSurfaceSource(game),
    ...slugField('game_genre', game.genre ?? undefined),
  });
}

/** Remix CTA click inside the game detail dialog (`#supply` detail -> remix conversion). */
export function reportGameDetailRemixClick(game: GameTrackableCard): void {
  send('ui_click', {
    page_name: 'creative_studio',
    area: 'game_detail',
    element: 'remix_game',
    ...OPENGAME_ATTRIBUTION,
    ...gameIdField(game.id),
    game_source: resolveGameSurfaceSource(game),
    ...slugField('game_genre', game.genre ?? undefined),
  });
}

/** Settled Game Studio search query (never per keystroke) for `#supply` zero-result analysis. */
export function reportGameSearchResult(rawQuery: string, resultCount: number): void {
  const keyword = searchKeyword(rawQuery);
  if (!keyword) return;
  send('game_search_result', {
    ...OPENGAME_ATTRIBUTION,
    search_id: newTrackingId(),
    search_keyword: keyword,
    query_length: keyword.length,
    result_count: Math.max(0, Math.floor(resultCount)),
    outcome: 'success',
  });
}

/** Game action result (play, copy_instruction, share_link, like, favorite) for `#supply` template engagement. */
export function reportGameActionResult(params: {
  action: 'play' | 'copy_instruction' | 'share_link' | 'like' | 'favorite';
  outcome: 'success' | 'failure' | 'fallback_manual' | 'unknown';
  game?: GameTrackableCard;
}): void {
  send('game_action_result', {
    ...OPENGAME_ATTRIBUTION,
    action: params.action,
    outcome: params.outcome,
    ...(params.game ? {
      ...gameIdField(params.game.id),
      game_source: resolveGameSurfaceSource(params.game),
      ...slugField('game_genre', params.game.genre ?? undefined),
    } : {}),
  });
}
