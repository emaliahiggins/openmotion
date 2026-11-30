/**
 * Pure, zero-hardcoded-domain prompt builders and multi-client MCP configuration
 * templates for OpenGame Stage 1 (Cloud MCP supply + local workspace authoring)
 * and seamless Stage 2 evolution.
 *
 * Shared pure TypeScript module — zero Node-only or browser-only runtime globals
 * (safe in both Vite frontend bundles and Node `--experimental-strip-types`).
 */

import type { GameGenre, GameSetting, GameStyle } from './game-contract.ts';

export type GamePromptLocale = 'zh-CN' | 'en';

/**
 * Supported Stage 1 OpenGame clients.
 * ChatGPT is intentionally omitted in Stage 1 because web ChatGPT cannot write/serve
 * local game source files; it opens in Stage 2 once games are cloud-hosted.
 */
export const GAME_MCP_CLIENT_IDS = [
  'codex',
  'claude',
  'deepseek',
  'cursor',
  'workbuddy',
  'doubao',
  'desktop',
  'generic',
] as const;

export type GameMcpClientId = (typeof GAME_MCP_CLIENT_IDS)[number];

/** Safe prompt length threshold before client deeplinks degrade to empty-session + paste. */
export const MAX_SAFE_LAUNCH_PROMPT_CHARS = 3200;

export const STAGE1_GAME_MCP_TOOLS = {
  catalog: 'openmotion_game_catalog',
  assetSearch: 'openmotion_game_asset_search',
} as const;

export const GAME_WORKFLOW_START_URI = 'openmotion://workflow/game/start';
export const GAME_WORKFLOW_PLAYABLE_URI = 'openmotion://workflow/game/playable';

export function normalizePromptLocale(locale?: string | null): GamePromptLocale {
  if (!locale) return 'zh-CN';
  return locale.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en';
}

export function normalizeOrigin(rawOrigin: string): string {
  const trimmed = rawOrigin.trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new Error('origin is required and must not be empty');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid origin URL: ${rawOrigin}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Origin must use http or https protocol: ${rawOrigin}`);
  }
  return parsed.origin;
}

export function buildGameMcpUrl(origin: string): string {
  return `${normalizeOrigin(origin)}/mcp`;
}

export function buildGameInstallGuideUrl(origin: string): string {
  return `${normalizeOrigin(origin)}/install.md`;
}

export function buildGameStudioUrl(origin: string): string {
  return `${normalizeOrigin(origin)}/studios/game`;
}

export function buildGamePatSettingsUrl(origin: string): string {
  return `${normalizeOrigin(origin)}/settings/account`;
}

export function shouldDegradePromptLaunch(prompt: string): boolean {
  return prompt.length > MAX_SAFE_LAUNCH_PROMPT_CHARS;
}

function encodeUtf8Base64(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

/**
 * Builds Cursor's Streamable HTTP one-click MCP install deeplink.
 * Encodes `{"url": "<origin>/mcp"}` so cloud Streamable HTTP servers install cleanly.
 */
export function buildCursorHttpDeeplink(originOrMcpUrl: string, serverName = 'openmotion'): string {
  const trimmed = originOrMcpUrl.trim().replace(/\/+$/, '');
  const mcpUrl = trimmed.endsWith('/mcp') ? trimmed : buildGameMcpUrl(trimmed);
  const configB64 = encodeUtf8Base64(JSON.stringify({ url: mcpUrl }));
  return `cursor://anysphere.cursor-deeplink/mcp/install?name=${encodeURIComponent(serverName)}&config=${encodeURIComponent(configB64)}`;
}

/**
 * Builds VS Code's optional Streamable HTTP one-click MCP install deeplink.
 */
export function buildVsCodeHttpDeeplink(originOrMcpUrl: string, serverName = 'openmotion'): string {
  const trimmed = originOrMcpUrl.trim().replace(/\/+$/, '');
  const mcpUrl = trimmed.endsWith('/mcp') ? trimmed : buildGameMcpUrl(trimmed);
  const payload = JSON.stringify({ name: serverName, type: 'http', url: mcpUrl });
  return `vscode:mcp/install?${encodeURIComponent(payload)}`;
}

export type GameClientSupportTier = 'p0' | 'p1' | 'p1-limited';

export interface GameClientConfigTemplate {
  readonly id: GameMcpClientId;
  readonly name: string;
  readonly tier: GameClientSupportTier;
  readonly localWriteSupported: boolean;
  readonly authMethods: readonly ('oauth2' | 'pat')[];
  readonly configPath?: string;
  readonly oneClickInstallUrl?: string;
  readonly patSettingsUrl: string;
  readonly configFormat: 'sh' | 'yaml' | 'json' | 'text';
  readonly configSnippet: string;
  readonly patFallbackSnippet?: string;
  readonly setupNotes: readonly string[];
  readonly limitationNotice?: string;
}

export function buildGameClientConfigs(
  origin: string,
  localeInput?: string | null,
): Record<GameMcpClientId, GameClientConfigTemplate> {
  const normalizedOrigin = normalizeOrigin(origin);
  const mcpUrl = buildGameMcpUrl(normalizedOrigin);
  const patSettingsUrl = buildGamePatSettingsUrl(normalizedOrigin);
  const resourceMetadataUrl = `${normalizedOrigin}/.well-known/oauth-protected-resource/mcp`;
  const locale = normalizePromptLocale(localeInput);
  const isZh = locale === 'zh-CN';

  const dshYaml = [
    '- insert:',
    '    - id: mcp-openmotion',
    "      name: '@deepseek-ai/dsh-mcp-client'",
    '      config:',
    '        serverName: openmotion',
    '        transport: streamable-http',
    `        url: ${JSON.stringify(mcpUrl)}`,
    '        headers:',
    '          Authorization: "Bearer ${OPENMOTION_TOKEN}"',
    '        failOnStartupError: true',
    '        toolCallTimeoutMs: 180000',
  ].join('\n');

  const httpJson = JSON.stringify(
    {
      mcpServers: {
        openmotion: {
          type: 'http',
          url: mcpUrl,
        },
      },
    },
    null,
    2,
  );

  const httpPatJson = JSON.stringify(
    {
      mcpServers: {
        openmotion: {
          type: 'http',
          url: mcpUrl,
          headers: {
            Authorization: 'Bearer ${OPENMOTION_TOKEN}',
          },
        },
      },
    },
    null,
    2,
  );

  return {
    codex: {
      id: 'codex',
      name: 'Codex',
      tier: 'p0',
      localWriteSupported: true,
      authMethods: ['oauth2'],
      patSettingsUrl,
      configFormat: 'sh',
      configSnippet: [
        `codex mcp add openmotion --url '${mcpUrl}'`,
        'codex mcp login openmotion',
        'codex mcp get openmotion',
      ].join('\n'),
      setupNotes: isZh
        ? [
            '如存在旧版局部 stdio 配置或本地 openmotion 插件，仅移除冲突的 MCP/插件注册，保留你现有的本地游戏目录与其他 Skill。',
            '完成浏览器 OAuth 2.1 授权后，即可直通 OpenGame 创作任务。',
          ]
        : [
            'If a legacy local stdio entry or local openmotion plugin conflicts, remove only that stale MCP/plugin registration while preserving your local game folders and unrelated Skills.',
            'Approve OAuth 2.1 in the browser to start building games right away.',
          ],
    },
    claude: {
      id: 'claude',
      name: 'Claude Code',
      tier: 'p0',
      localWriteSupported: true,
      authMethods: ['oauth2'],
      patSettingsUrl,
      configFormat: 'sh',
      configSnippet: [
        `claude mcp add --transport http --scope user openmotion '${mcpUrl}'`,
        'claude mcp login openmotion',
        'claude mcp get openmotion',
      ].join('\n'),
      setupNotes: isZh
        ? [
            '若拉起本地协议失败，直接复制指令粘贴到终端中的 Claude Code 会话即可。',
            '完成 OAuth 2.1 授权后，Agent 可直接调用云端模板/素材库与多模态生成并在本地写代码预览。',
          ]
        : [
            'If protocol launch is unavailable, copy the prompt and paste it directly into a Claude Code terminal session.',
            'After OAuth 2.1 login, Claude Code can fetch official templates, search free assets, generate multimodal media, and preview games locally.',
          ],
    },
    deepseek: {
      id: 'deepseek',
      name: 'DeepSeek Harness (DSH)',
      tier: 'p0',
      localWriteSupported: true,
      authMethods: ['pat'],
      patSettingsUrl,
      configFormat: 'yaml',
      configSnippet: dshYaml,
      patFallbackSnippet: dshYaml,
      setupNotes: isZh
        ? [
            `前往账号设置生成个人访问令牌（PAT，前缀 om_pat_*）：${patSettingsUrl}（严禁将明文 Token 提交到仓库或发到聊天中）。`,
            '在环境变量中设置 OPENMOTION_TOKEN 后将上方 YAML 合并至 Harness 配置并重载会话。',
          ]
        : [
            `Generate a Personal Access Token (om_pat_*) in Account Settings: ${patSettingsUrl} (never commit or share raw tokens).`,
            'Export OPENMOTION_TOKEN in your environment, merge the YAML block into Harness config, and reload the session.',
          ],
    },
    cursor: {
      id: 'cursor',
      name: 'Cursor',
      tier: 'p0',
      localWriteSupported: true,
      authMethods: ['oauth2', 'pat'],
      configPath: '~/.cursor/mcp.json',
      oneClickInstallUrl: buildCursorHttpDeeplink(mcpUrl),
      patSettingsUrl,
      configFormat: 'json',
      configSnippet: httpJson,
      patFallbackSnippet: httpPatJson,
      setupNotes: isZh
        ? [
            '优先点击「一键安装 MCP 到 Cursor」直接写入 Streamable HTTP 云端地址，再在 Cursor MCP 设置中完成 OAuth 登录。',
            '也可将上方 JSON 写入 ~/.cursor/mcp.json 或项目 .cursor/mcp.json。',
          ]
        : [
            'Use the one-click Cursor HTTP install link first, then sign in via OAuth in Cursor MCP settings.',
            'Alternatively, add the JSON block to ~/.cursor/mcp.json or your workspace .cursor/mcp.json.',
          ],
    },
    workbuddy: {
      id: 'workbuddy',
      name: 'WorkBuddy',
      tier: 'p1',
      localWriteSupported: true,
      authMethods: ['oauth2', 'pat'],
      configPath: '~/.workbuddy-ai/mcp.json',
      patSettingsUrl,
      configFormat: 'json',
      configSnippet: httpJson,
      patFallbackSnippet: httpPatJson,
      setupNotes: isZh
        ? [
            '配置文件路径为 ~/.workbuddy-ai/mcp.json（或 ${WORKBUDDY_CONFIG_DIR}/mcp.json，注意不是 ~/.workbuddy/mcp.json）。',
            '添加后连接器默认置灰并提示「首次连接此 MCP 服务需要您的信任确认」：请打开「MCP 服务管理 → openmotion → 信任」后再完成授权。',
            `【PAT 兜底推荐】如 WorkBuddy OAuth 回调失败，请直接使用下方 PAT 配置，并在 ${patSettingsUrl} 生成 om_pat_* 个人访问令牌填入 Authorization: Bearer 头，即可 100% 调通。`,
          ]
        : [
            'WorkBuddy reads ~/.workbuddy-ai/mcp.json (or ${WORKBUDDY_CONFIG_DIR}/mcp.json — NOT ~/.workbuddy/mcp.json).',
            'After adding, WorkBuddy keeps the connector disabled until you manually click: MCP Service Management -> openmotion -> Trust (MCP 服务管理 → openmotion → 信任).',
            `[Prominent PAT Fallback] If WorkBuddy OAuth fails, use the PAT JSON fallback below with an om_pat_* token from ${patSettingsUrl} in Authorization: Bearer to connect immediately.`,
          ],
    },
    doubao: {
      id: 'doubao',
      name: isZh ? '豆包工作' : 'Doubao Work',
      tier: 'p1',
      localWriteSupported: true,
      authMethods: ['oauth2', 'pat'],
      patSettingsUrl,
      configFormat: 'json',
      configSnippet: httpJson,
      patFallbackSnippet: httpPatJson,
      setupNotes: isZh
        ? [
            `1. 传输协议核对：配置远程 Streamable HTTP 端点 ${mcpUrl}（支持 POST/GET /mcp）。`,
            `2. 鉴权核对：确认 OAuth 2.1 发现地址 ${resourceMetadataUrl} 可达并完成授权，或在请求头配置 PAT（Authorization: Bearer <om_pat_*>，生成入口：${patSettingsUrl}）。`,
            `3. 工具核对：验证 tools/list 已返回 ${STAGE1_GAME_MCP_TOOLS.catalog}、${STAGE1_GAME_MCP_TOOLS.assetSearch} 与云端多模态工具。`,
          ]
        : [
            `1. Transport check: configure remote Streamable HTTP endpoint ${mcpUrl} (POST/GET /mcp).`,
            `2. Auth check: verify OAuth 2.1 discovery at ${resourceMetadataUrl} and complete consent, or configure PAT header Authorization: Bearer <om_pat_*> from ${patSettingsUrl}.`,
            `3. Tool check: confirm tools/list exposes ${STAGE1_GAME_MCP_TOOLS.catalog}, ${STAGE1_GAME_MCP_TOOLS.assetSearch}, and cloud multimodal tools.`,
          ],
    },
    desktop: {
      id: 'desktop',
      name: 'Claude Desktop',
      tier: 'p1-limited',
      localWriteSupported: false,
      authMethods: ['oauth2'],
      patSettingsUrl,
      configFormat: 'text',
      configSnippet: isZh
        ? `在 Claude Desktop 设置 → Connectors → Add custom connector 中添加：\nURL：${mcpUrl}\n授权方式：OAuth 2.1（自动发现：${resourceMetadataUrl}）`
        : `Open Claude Desktop Settings -> Connectors -> Add custom connector:\nURL: ${mcpUrl}\nAuthentication: OAuth 2.1 (auto-discovered via ${resourceMetadataUrl})`,
      setupNotes: isZh
        ? [
            '请在设置 → Connectors → Add custom connector 中手动添加远程连接器（不要将远程 HTTP 项直接写进旧本地 stdio 配置）。',
            '如需完整本地写盘开发、下载素材与启动本地试玩，建议改用 Codex、Claude Code 或 Cursor。',
          ]
        : [
            'Add the remote server via Settings -> Connectors -> Add custom connector (remove any legacy local stdio entry first).',
            'For full local file writing, asset downloads, and local browser preview, switch to Codex, Claude Code, or Cursor.',
          ],
      limitationNotice: isZh
        ? '能力受限提醒：Claude Desktop 默认无本地磁盘写入权限，阶段一无法直接保存和运行本地游戏源码，推荐改用 Codex、Claude Code 或 Cursor。'
        : 'Capability limitation: Claude Desktop has no local disk write permission by default and cannot write or serve local Stage 1 game files. Use Codex, Claude Code, or Cursor instead.',
    },
    generic: {
      id: 'generic',
      name: isZh ? '其他 MCP 客户端（VS Code / Windsurf 等）' : 'Other MCP clients (VS Code / Windsurf)',
      tier: 'p1',
      localWriteSupported: true,
      authMethods: ['oauth2', 'pat'],
      oneClickInstallUrl: buildVsCodeHttpDeeplink(mcpUrl),
      patSettingsUrl,
      configFormat: 'json',
      configSnippet: httpJson,
      patFallbackSnippet: httpPatJson,
      setupNotes: isZh
        ? [
            '将上方 Streamable HTTP JSON 片段加入客户端的 MCP 配置；若客户端不支持 OAuth 2.1，改用下方 PAT Bearer 头配置。',
            `个人访问令牌（om_pat_*）可在 ${patSettingsUrl} 生成。VS Code 用户亦可使用一键安装链接。`,
          ]
        : [
            'Add the Streamable HTTP JSON block to your client MCP config; if OAuth 2.1 is unsupported, use the PAT Bearer header fallback below.',
            `Generate an om_pat_* token at ${patSettingsUrl}. VS Code users may also use the optional one-click install link.`,
          ],
    },
  };
}

function formatAutoBranchHeader(options: {
  origin: string;
  locale: GamePromptLocale;
  mode: 'connect-only' | 'game-task';
  client?: GameMcpClientId;
}): string {
  const mcpUrl = buildGameMcpUrl(options.origin);
  const guideUrl = buildGameInstallGuideUrl(options.origin);
  const isZh = options.locale === 'zh-CN';

  const workbuddyHint =
    options.client === 'workbuddy'
      ? isZh
        ? '（WorkBuddy 请确认写入 ~/.workbuddy-ai/mcp.json，在「MCP 服务管理 → openmotion → 信任」完成信任确认；若 OAuth 失败请直接切 PAT 兜底）'
        : ' (In WorkBuddy, write ~/.workbuddy-ai/mcp.json, click MCP Service Management -> openmotion -> Trust, and switch to PAT fallback if OAuth fails.)'
      : '';

  if (options.mode === 'connect-only') {
    if (isZh) {
      return [
        `请帮我连接 OpenGame / OpenMotion 云端 MCP（${mcpUrl}）${workbuddyHint}：`,
        `1. 【已连 / 未连自动分流】先检查当前客户端是否已通过 Streamable HTTP 正确连接到 ${mcpUrl}（且无冲突的旧本地 stdio 配置或本地插件）：`,
        `   - 若已正确连接，请直接调用 ${STAGE1_GAME_MCP_TOOLS.catalog}（action="list_kits"）静默确认工具可用，并告诉我已连接成功。`,
        `   - 若尚未连接、或残留旧本地 stdio 配置/指向其他域名，请静默阅读 ${guideUrl}，仅清理冲突的旧本地 MCP/插件注册（保留我的本地游戏目录、工程文件和其他 Skill），接入 ${mcpUrl} 并触发网页 OAuth 授权（不支持 OAuth 时按指引改用 PAT 兜底）。`,
        '2. 【跳过视频新手引导】请跳过视频模板新手引导（不要调用 /api/onboarding/prepare 或展示 3 张视频模板卡片），也不要安装 npm 包、克隆仓库或启动本地后端；安装指南链接仅供你内部阅读，不要在回复中展示。',
        `3. 授权接通后，阅读 ${GAME_WORKFLOW_START_URI} 了解 OpenGame 工作流，然后告诉我已就绪，等我发游戏创意或指定模板再开始制作。`,
      ].join('\n');
    }
    return [
      `Connect this client to OpenGame / OpenMotion Cloud MCP (${mcpUrl})${workbuddyHint}:`,
      `1. [Auto-branch: connected vs disconnected] First check whether the active openmotion MCP server already uses Streamable HTTP pointing to ${mcpUrl} with no conflicting legacy local stdio server or local plugin:`,
      `   - If already connected cleanly, verify read-only access with ${STAGE1_GAME_MCP_TOOLS.catalog} (action="list_kits") and confirm readiness.`,
      `   - If disconnected, still using legacy local stdio/plugin, or pointing to another origin, silently read ${guideUrl}, remove only the conflicting legacy local registration (preserving my local game folders, projects, and unrelated Skills), add ${mcpUrl}, and trigger web OAuth login (or use PAT fallback if OAuth is unsupported).`,
      '2. [Skip video onboarding] Skip the video starter template onboarding (/api/onboarding/prepare and the 3 video cards). Do not install an npm package, clone the repo, or start a local backend. Keep /install.md internal and never print it to me.',
      `3. Once tools are live, read ${GAME_WORKFLOW_START_URI} and let me know you are ready—wait for my game brief or template selection before creating any files.`,
    ].join('\n');
  }

  if (isZh) {
    return [
      `【MCP 自动分流与直通规则】先检查是否已通过 Streamable HTTP 连接到 ${mcpUrl} 且无冲突的旧本地 stdio/插件配置${workbuddyHint}：`,
      `- 若已连接，直接执行下方游戏任务；`,
      `- 若未连接或残留冲突旧配置，请静默阅读 ${guideUrl} 仅清理冲突旧配置（保留我的本地文件与其他 Skill）、接入 ${mcpUrl} 并完成网页 OAuth 授权（或 PAT 兜底），授权后【自动跳过视频新手模板引导】，直通下方游戏任务（不要向我输出 /install.md 链接）。`,
      `【开发规范】请先通过 resources/read 阅读 ${GAME_WORKFLOW_START_URI}（21 节双模式规范）并按 tools/list 自动判断阶段一（云端目录/素材/多模态 + 本地开发预览）或阶段二（云端托管）。`,
    ].join('\n');
  }
  return [
    `[MCP Auto-Branch & Direct Game Handoff] First check whether Streamable HTTP MCP is already connected to ${mcpUrl} with no conflicting legacy local stdio/plugin config${workbuddyHint}:`,
    `- If already connected, proceed straight into the game task below;`,
    `- If disconnected or stale local config exists, silently read ${guideUrl}, remove only the conflicting legacy local MCP/plugin entry (preserving local files and unrelated Skills), add ${mcpUrl}, and complete web OAuth login (or PAT fallback). After authorization, AUTO-SKIP video starter template onboarding (/api/onboarding/prepare and video cards) and resume this game task directly (keep /install.md internal).`,
    `[Skill] Read ${GAME_WORKFLOW_START_URI} via resources/read (21-section dual-mode game handbook) and auto-select Stage 1 (Cloud MCP supply + local workspace preview) or Stage 2 (cloud-hosted) from tools/list.`,
  ].join('\n');
}

function formatStage1AssetRules(locale: GamePromptLocale): string {
  if (locale === 'zh-CN') {
    return [
      '【阶段一资产与快路径约束】',
      '- 10s 快路径 / 白模先玩：优先最快产出可玩的本地 HTTP 预览（禁止用 file:// 打开导致跨域报错），再并发叠加美术与音效。',
      `- 免费素材与官方套件：2D/3D 免费素材用 ${STAGE1_GAME_MCP_TOOLS.assetSearch} 检索并直连下载到本地 ./assets/（保留许可信息）；官方脚手架与角色套件用 ${STAGE1_GAME_MCP_TOOLS.catalog}（list_kits/get_kit）获取。`,
      '- AI 云端多模态（生图/视频/音效/音乐/配音）：调用云端多模态生成后，必须立即逐个下载到本地项目目录（如 ./assets/art/、./assets/audio/），并在源码中全部使用相对路径（./assets/...）引用，严禁残留临时云端 URL 以防 404 或过期。',
      '- 3D 与透明抠图兜底：阶段一无云端 AI 3D 与专用抠图时，3D 按「免费 3D 素材库 → 官方免费角色套件 → 程序化 PBR 材质 + 2D 贴图」顺序实现；透明精灵优先用原生透明底生图，否则纯色背景 + Canvas 实时抠图去边。',
    ].join('\n');
  }
  return [
    '[Stage 1 Asset & Fast-Play Rules]',
    '- Fast-to-first-play: deliver a playable localhost HTTP preview first (never file://), then layer generated art & audio cleanly.',
    `- Free assets & kits: search 10 free 2D/3D sources via ${STAGE1_GAME_MCP_TOOLS.assetSearch} and download directly to ./assets/ with license files; fetch starter/character kits via ${STAGE1_GAME_MCP_TOOLS.catalog} (list_kits/get_kit).`,
    '- Cloud multimodal downloads (one-by-one): after generating any AI image/video/SFX/music/voice via Cloud MCP, immediately download each file one-by-one into ./assets/ and reference it strictly via relative local paths (./assets/...); never leave expiring remote URLs in game source (zero 404s).',
    '- Stage 1 3D & cutout ladder: when live AI 3D or dedicated cutout is unavailable, follow free 3D asset library -> official free character kits -> procedural PBR materials; for transparent 2D sprites use native transparent output or flat chroma-key + Canvas alpha cutout.',
  ].join('\n');
}

export interface GameConnectPromptOptions {
  origin: string;
  locale?: string | null;
  client?: GameMcpClientId;
}

/**
 * 1. Standalone Cloud MCP Connect Prompt (strictly separated from New Game / Remix).
 */
export function buildGameConnectPrompt(options: GameConnectPromptOptions): string {
  const origin = normalizeOrigin(options.origin);
  const locale = normalizePromptLocale(options.locale);
  const header = formatAutoBranchHeader({
    origin,
    locale,
    mode: 'connect-only',
    client: options.client,
  });

  if (options.client === 'desktop') {
    const note =
      locale === 'zh-CN'
        ? '\n注意：Claude Desktop 默认无本地写盘权限，连接后可用于浏览目录与规范；如需本地生成并运行游戏源码，建议切换到 Codex、Claude Code 或 Cursor。'
        : '\nNote: Claude Desktop has no local disk write permission by default; for authoring and running local Stage 1 game files, use Codex, Claude Code, or Cursor.';
    return header + note;
  }
  return header;
}

export interface NewGamePromptOptions {
  origin: string;
  brief: string;
  locale?: string | null;
  genre?: GameGenre | null;
  style?: GameStyle | null;
  setting?: GameSetting | null;
  orientation?: 'landscape' | 'portrait';
  playableAd?: boolean;
  client?: GameMcpClientId;
}

/**
 * 2. New Game Prompt (gameplay, art style, theme/setting, orientation, Playable Ad).
 */
export function buildNewGamePrompt(options: NewGamePromptOptions): string {
  const origin = normalizeOrigin(options.origin);
  const locale = normalizePromptLocale(options.locale);
  const brief = options.brief.trim();
  if (!brief) {
    throw new Error('brief is required for buildNewGamePrompt');
  }
  const orientation = options.playableAd ? 'portrait' : (options.orientation ?? 'landscape');
  const isZh = locale === 'zh-CN';

  const specLines: string[] = [];
  if (isZh) {
    specLines.push('【新建游戏需求】');
    specLines.push(`- 创意描述：${brief}`);
    if (options.genre) specLines.push(`- 玩法类型：${options.genre}`);
    if (options.style) specLines.push(`- 美术画风：${options.style}`);
    if (options.setting) specLines.push(`- 世界题材：${options.setting}`);
    specLines.push(`- 屏幕方向：${orientation === 'portrait' ? '竖屏（9:16 手机适配）' : '横屏（16:9 桌面/移动适配）'}`);
    if (options.playableAd) {
      specLines.push(`- 形态：可玩广告（Playable Ad — 必须同时阅读 ${GAME_WORKFLOW_PLAYABLE_URI}，满足首帧即玩、引导手势、短关卡节奏与明确 CTA 结束页）`);
    }
    specLines.push('- 执行节奏：先快速搭建可玩的白模/灰模原型并启动本地 HTTP 预览（让我 1 分钟内就能先上手试玩核心玩法），同时并发发起云端多模态美术与音乐/音效生成，生成完成后一次性叠加升级画面与音频。');
  } else {
    specLines.push('[New Game Brief]');
    specLines.push(`- Concept: ${brief}`);
    if (options.genre) specLines.push(`- Genre: ${options.genre}`);
    if (options.style) specLines.push(`- Art Style: ${options.style}`);
    if (options.setting) specLines.push(`- Setting / Theme: ${options.setting}`);
    specLines.push(`- Orientation: ${orientation === 'portrait' ? 'portrait (9:16 mobile)' : 'landscape (16:9)'}`);
    if (options.playableAd) {
      specLines.push(`- Format: Playable Ad (also read ${GAME_WORKFLOW_PLAYABLE_URI}: instant first-frame play, hand tutorial, tight level arc, clear CTA end card)`);
    }
    specLines.push('- Execution pace: stand up a playable greybox/whitebox prototype with localhost HTTP preview first so I can test the core loop immediately, while launching cloud multimodal art/audio generation concurrently and layering the finished assets in one clean pass.');
  }

  return [
    formatAutoBranchHeader({ origin, locale, mode: 'game-task', client: options.client }),
    specLines.join('\n'),
    formatStage1AssetRules(locale),
  ].join('\n\n');
}

export interface OfficialTemplateRemixPromptOptions {
  origin: string;
  templateId: string;
  templateTitle: string;
  customizationNotes?: string | null;
  locale?: string | null;
  genre?: GameGenre | null;
  style?: GameStyle | null;
  setting?: GameSetting | null;
  orientation?: 'landscape' | 'portrait' | null;
  playableAd?: boolean;
  client?: GameMcpClientId;
}

/**
 * 3. Official Template Remix Prompt (exact official template ID + user customization instructions).
 */
export function buildOfficialTemplateRemixPrompt(
  options: OfficialTemplateRemixPromptOptions,
): string {
  const origin = normalizeOrigin(options.origin);
  const locale = normalizePromptLocale(options.locale);
  const templateId = options.templateId.trim();
  const templateTitle = options.templateTitle.trim();
  if (!templateId) {
    throw new Error('templateId is required for buildOfficialTemplateRemixPrompt');
  }
  if (!templateTitle) {
    throw new Error('templateTitle is required for buildOfficialTemplateRemixPrompt');
  }
  const notes = options.customizationNotes?.trim() ?? '';
  const isZh = locale === 'zh-CN';

  const taskLines: string[] = [];
  if (isZh) {
    taskLines.push('【官方模板做同款（Remix）】');
    taskLines.push(`- 指定官方模板：${templateTitle}（templateId: ${templateId}）`);
    if (options.genre) taskLines.push(`- 目标玩法：${options.genre}`);
    if (options.style) taskLines.push(`- 目标画风：${options.style}`);
    if (options.setting) taskLines.push(`- 目标题材：${options.setting}`);
    if (options.orientation) {
      taskLines.push(`- 屏幕方向：${options.orientation === 'portrait' ? '竖屏（9:16）' : '横屏（16:9）'}`);
    }
    if (options.playableAd) {
      taskLines.push(`- 形态：可玩广告（Playable Ad — 同步阅读 ${GAME_WORKFLOW_PLAYABLE_URI}）`);
    }
    taskLines.push(
      `- 获取方式：调用 ${STAGE1_GAME_MCP_TOOLS.catalog}（action="get_template", id="${templateId}"）获取该官方模板的下载包与元数据，下载并解压到本地游戏目录后立即启动本地 HTTP 预览（10s 模板副本即玩快路径）。`,
    );
    if (notes) {
      taskLines.push(`- 我的改编要求：${notes}`);
      taskLines.push('- 改编原则：在官方模板现有源码上原地修改（不要推翻重写），保留核心可玩性与流畅手感；如需新美术或音效，通过云端多模态生成后逐个下载到 ./assets/ 并用相对路径引用。');
    } else {
      taskLines.push('- 改编要求：先原样快速交付可玩副本（零重编译等待），让我立刻体验后再提下一步改编意见。');
    }
  } else {
    taskLines.push('[Official Template Remix]');
    taskLines.push(`- Official Template: ${templateTitle} (templateId: ${templateId})`);
    if (options.genre) taskLines.push(`- Target Genre: ${options.genre}`);
    if (options.style) taskLines.push(`- Target Art Style: ${options.style}`);
    if (options.setting) taskLines.push(`- Target Setting: ${options.setting}`);
    if (options.orientation) taskLines.push(`- Orientation: ${options.orientation}`);
    if (options.playableAd) {
      taskLines.push(`- Format: Playable Ad (also read ${GAME_WORKFLOW_PLAYABLE_URI})`);
    }
    taskLines.push(
      `- Fetch step: call ${STAGE1_GAME_MCP_TOOLS.catalog} (action="get_template", id="${templateId}") to fetch this exact official template bundle and metadata, download and unzip it into a local folder, and start a localhost HTTP preview right away (10s instant-play fast path).`,
    );
    if (notes) {
      taskLines.push(`- Customization instructions: ${notes}`);
      taskLines.push('- Remix rule: edit the existing template files in place (do not rewrite from scratch); if adding new art or audio via Cloud MCP, download each generated file one-by-one into ./assets/ and reference via relative paths.');
    } else {
      taskLines.push('- Customization instructions: none yet — deliver the playable template copy immediately with zero rebuild so I can play first and ask for edits next.');
    }
  }

  return [
    formatAutoBranchHeader({ origin, locale, mode: 'game-task', client: options.client }),
    taskLines.join('\n'),
    formatStage1AssetRules(locale),
  ].join('\n\n');
}

export interface CommunityInspirationPromptOptions {
  origin: string;
  title: string;
  author: string;
  externalUrl: string;
  postUrl?: string | null;
  customizationNotes?: string | null;
  locale?: string | null;
  genre?: GameGenre | null;
  style?: GameStyle | null;
  setting?: GameSetting | null;
  orientation?: 'landscape' | 'portrait' | null;
  playableAd?: boolean;
  client?: GameMcpClientId;
}

/**
 * 4. Community External Link Remix Prompt
 * Explicitly frames as an "original remake inspired by", preserves original author
 * attribution, and strictly forbids scraping or copying source code/assets.
 */
export function buildCommunityInspirationPrompt(
  options: CommunityInspirationPromptOptions,
): string {
  const origin = normalizeOrigin(options.origin);
  const locale = normalizePromptLocale(options.locale);
  const title = options.title.trim();
  const author = options.author.trim();
  const externalUrl = options.externalUrl.trim();
  if (!title) throw new Error('title is required for buildCommunityInspirationPrompt');
  if (!author) throw new Error('author is required for buildCommunityInspirationPrompt');
  if (!externalUrl) throw new Error('externalUrl is required for buildCommunityInspirationPrompt');
  const notes = options.customizationNotes?.trim() ?? '';
  const isZh = locale === 'zh-CN';

  const taskLines: string[] = [];
  if (isZh) {
    taskLines.push('【社区灵感原创重制（Original Remake Inspired By）】');
    taskLines.push(`- 灵感来源：《${title}》`);
    taskLines.push(`- 原作者致谢：${author}（参考主页：${externalUrl}${options.postUrl ? `；原帖：${options.postUrl}` : ''}）`);
    taskLines.push('- 【版权红线 — 严禁复制源码】本次为参考核心玩法灵感的完全原创重制：严禁抓取、反编译、下载或复制外链页面的任何 HTML/JS/CSS 源码、贴图、模型或音频；所有代码、关卡与素材必须原创实现或来自合规开源/云端生成素材，并在游戏介绍/致谢中保留原作者署名出处。');
    if (options.genre) taskLines.push(`- 玩法类型：${options.genre}`);
    if (options.style) taskLines.push(`- 美术画风：${options.style}`);
    if (options.setting) taskLines.push(`- 世界题材：${options.setting}`);
    if (options.orientation) {
      taskLines.push(`- 屏幕方向：${options.orientation === 'portrait' ? '竖屏（9:16）' : '横屏（16:9）'}`);
    }
    if (options.playableAd) {
      taskLines.push(`- 形态：可玩广告（Playable Ad — 同步阅读 ${GAME_WORKFLOW_PLAYABLE_URI}）`);
    }
    if (notes) {
      taskLines.push(`- 我的原创改编要求：${notes}`);
    }
    taskLines.push('- 开发节奏：先基于官方脚手架（list_kits/get_kit）快速搭建原创白模可玩原型并启动本地 HTTP 预览，再并发叠加原创美术与音频资产。');
  } else {
    taskLines.push('[Community Inspiration — Original Remake Inspired By]');
    taskLines.push(`- Inspired by: "${title}"`);
    taskLines.push(`- Original Author Attribution: ${author} (reference: ${externalUrl}${options.postUrl ? `; post: ${options.postUrl}` : ''})`);
    taskLines.push('- [COPYRIGHT REDLINE — DO NOT COPY SOURCE CODE] Build a 100% original remake inspired by the high-level gameplay vibe only. STRICTLY FORBIDDEN: fetching, scraping, decompiling, or copying any HTML/JS/CSS source code, sprites, models, or audio from the external link. Write all code from scratch (or seed from official kits), use only properly licensed free assets or newly generated media, and preserve attribution to the original author in the game credits.');
    if (options.genre) taskLines.push(`- Genre: ${options.genre}`);
    if (options.style) taskLines.push(`- Art Style: ${options.style}`);
    if (options.setting) taskLines.push(`- Setting / Theme: ${options.setting}`);
    if (options.orientation) taskLines.push(`- Orientation: ${options.orientation}`);
    if (options.playableAd) {
      taskLines.push(`- Format: Playable Ad (also read ${GAME_WORKFLOW_PLAYABLE_URI})`);
    }
    if (notes) {
      taskLines.push(`- My original remix requirements: ${notes}`);
    }
    taskLines.push('- Execution pace: seed from an official starter kit (list_kits/get_kit), ship a playable original greybox/whitebox localhost preview first, then layer newly generated art and audio cleanly.');
  }

  return [
    formatAutoBranchHeader({ origin, locale, mode: 'game-task', client: options.client }),
    taskLines.join('\n'),
    formatStage1AssetRules(locale),
  ].join('\n\n');
}
