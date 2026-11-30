import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  GAME_MCP_CLIENT_IDS,
  GAME_WORKFLOW_PLAYABLE_URI,
  GAME_WORKFLOW_START_URI,
  MAX_SAFE_LAUNCH_PROMPT_CHARS,
  STAGE1_GAME_MCP_TOOLS,
  buildCommunityInspirationPrompt,
  buildCursorHttpDeeplink,
  buildGameClientConfigs,
  buildGameConnectPrompt,
  buildGameInstallGuideUrl,
  buildGameMcpUrl,
  buildGamePatSettingsUrl,
  buildGameStudioUrl,
  buildNewGamePrompt,
  buildOfficialTemplateRemixPrompt,
  buildVsCodeHttpDeeplink,
  normalizeOrigin,
  shouldDegradePromptLaunch,
} from '../shared/game-prompts.ts';
import {
  getWorkflow,
  phase1WorkflowNames,
  readWorkflowResource,
  workflowRegistry,
  workflowResources,
} from '../shared/workflow.ts';
import { renderCloudInstallGuide } from '../src/services/cloud-onboarding.ts';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

const EXPECTED_21_GAME_SECTIONS = [
  'start',
  'provenance',
  'brief',
  'gates',
  'controls',
  'craft',
  'lookup',
  'sourcing',
  'genres',
  'playable',
  'flow',
  'design',
  'style',
  'sprites',
  'animation',
  'procedural',
  'audio',
  'textures',
  'review',
  'wechat',
  'taptap',
] as const;

describe('21-Section Game Dev Skill & Dual-Mode Workflow', () => {
  it('registers all 21 game sections and exposes them through Cloud MCP workflow resources', async () => {
    const sections = Object.keys(workflowRegistry.game.sections);
    assert.equal(sections.length, 21, 'Game workflow must expose exactly 21 sections');
    assert.deepEqual([...sections].sort(), [...EXPECTED_21_GAME_SECTIONS].sort());
    assert.ok(phase1WorkflowNames.includes('game'), 'game must be included in phase1WorkflowNames');

    const resources = workflowResources();
    const gameUris = resources
      .map((item) => item.uri)
      .filter((uri) => uri.startsWith('openmotion://workflow/game/'));
    assert.equal(gameUris.length, 21);

    for (const section of EXPECTED_21_GAME_SECTIONS) {
      const uri = `openmotion://workflow/game/${section}`;
      assert.ok(gameUris.includes(uri), `Missing MCP workflow resource: ${uri}`);
      const direct = await getWorkflow(section, 'game');
      assert.ok(direct.content.trim().length > 50, `Empty section content: game/${section}`);
      const viaResource = await readWorkflowResource(uri, '');
      const parsed = JSON.parse(viaResource.text) as { workflow: string; section: string; contentHash: string };
      assert.equal(parsed.workflow, 'game');
      assert.equal(parsed.section, section);
      assert.equal(parsed.contentHash, direct.contentHash);
    }

    await stat(path.join(REPO_ROOT, 'skills/openmotion-game/scripts/game_model_tools.py'));
    await assert.rejects(
      stat(path.join(REPO_ROOT, 'skills/openmotion-game/references/game-meshy-api.md')),
      { code: 'ENOENT' },
    );
    await assert.rejects(
      stat(path.join(REPO_ROOT, 'skills/openmotion-game/references/game-meshy-input-rules.md')),
      { code: 'ENOENT' },
    );
  });

  it('enforces dual-mode switching, dogfooding fast path, Stage 1 asset rules, and local porting specs', async () => {
    const start = (await getWorkflow('start', 'game')).content;
    assert.match(start, /Execution Mode \(Auto-Detect From `tools\/list`/);
    assert.match(start, /openmotion_game_catalog/);
    assert.match(start, /openmotion_game_asset_search/);
    assert.match(start, /list_templates.*get_template.*list_kits.*get_kit/);
    assert.match(start, /Stage 1 — Cloud MCP Supply \+ Local Workspace/);
    assert.match(start, /Stage 2 — Cloud-Hosted Shelf \/ Sandbox/);
    assert.match(start, /10s Official Template Copy Instant Play/);
    assert.match(start, /Whitebox \/ Greybox Prototype Preview First/);
    assert.match(start, /download every generated file individually one-by-one/i);
    assert.match(start, /relative local paths/i);
    assert.match(start, /Stage 1 3D & Transparent Cutout Ladder/);
    assert.match(start, /`taptap`/);
    assert.match(start, /`wechat`/);

    const gates = (await getWorkflow('gates', 'game')).content;
    assert.match(gates, /Whitebox Preview First/);
    assert.match(gates, /10s instant play/);

    const flow = (await getWorkflow('flow', 'game')).content;
    assert.match(flow, /Stage 1 Local Workspace vs Stage 2 Hosted Workspace/);
    assert.match(flow, /openmotion_game_catalog/);
    assert.match(flow, /openmotion_game_asset_search/);

    const audio = (await getWorkflow('audio', 'game')).content;
    assert.match(audio, /Stage 1 \(local workspace\)/);
    assert.match(audio, /\.\/assets\/audio\//);

    const anim3d = (await getWorkflow('animation', 'game')).content;
    assert.match(anim3d, /openmotion_game_asset_search/);
    assert.match(anim3d, /openmotion_game_catalog/);
    assert.match(anim3d, /Official free character kits/);

    const sprites = (await getWorkflow('sprites', 'game')).content;
    assert.match(sprites, /Stage 1 local workspaces/);
    assert.match(sprites, /Canvas alpha cutout/);

    const sourcing = (await getWorkflow('sourcing', 'game')).content;
    assert.match(sourcing, /openmotion_game_asset_search/);
    assert.match(sourcing, /polyhaven/);
    assert.match(sourcing, /kenney/);

    const wechat = (await getWorkflow('wechat', 'game')).content;
    assert.match(wechat, /Stage 1.*Local Disk|Dual-Mode: Stage 1 Local Disk/);
    assert.match(wechat, /node wechat-minigame\/mock-wx-test\.js/);
    assert.match(wechat, /WeChat Developer Tools/);

    const taptap = (await getWorkflow('taptap', 'game')).content;
    assert.match(taptap, /Stage 1 Local Workspace Packaging/);
    assert.match(taptap, /<slug>-taptap\.zip/);
    assert.match(taptap, /INVALID_ROOT_DIRECTORY/);
    assert.match(taptap, /--dry-run/);

    const entrySkill = await readFile(path.join(REPO_ROOT, 'skills/openmotion/SKILL.md'), 'utf8');
    assert.match(entrySkill, /OpenGame/);
    assert.match(entrySkill, /openmotion-game/);
    assert.match(entrySkill, /openmotion:\/\/workflow\/game\/start/);
  });
});

describe('MCP Onboarding / Install Guide (OpenGame + OpenMotion, Zero Hardcoded Domain)', () => {
  it('elevates OpenGame, enforces auto-branching & video-onboarding skip, and documents all clients cleanly', async () => {
    const raw = await readFile(path.join(REPO_ROOT, 'docs/install.md'), 'utf8');
    assert.doesNotMatch(
      raw,
      /https?:\/\/(?!releases\.open-design\.ai\b)[a-z0-9-]+\.open-design\.ai/i,
      'docs/install.md must never hardcode a production app/apps subdomain',
    );

    const testOrigin = 'https://staging-games.example.test';
    const rendered = await renderCloudInstallGuide({
      runtimeRoot: REPO_ROOT,
      publicOrigin: testOrigin,
    });

    assert.ok(rendered.includes(`${testOrigin}/studios/game`));
    assert.ok(rendered.includes(`${testOrigin}/mcp`));
    assert.ok(!rendered.includes('{{'));

    // Auto-branching & game task video onboarding bypass
    assert.match(rendered, /Connected vs disconnected auto-branching/);
    assert.match(rendered, /auto-skip `\/api\/onboarding\/prepare` and the three video starter template onboarding cards/i);
    assert.match(rendered, /openmotion:\/\/workflow\/game\/start/);

    // Client coverage & Plane ticket fixes (OPEND-5850, OPEND-5865, OPEND-5856)
    assert.match(rendered, /Codex/);
    assert.match(rendered, /never\*\* wipe unrelated local Skills/i);
    assert.match(rendered, /Claude Code \(CC\)/);
    assert.match(rendered, /DeepSeek Harness \(DSH\)/);
    assert.match(rendered, /transport: streamable-http/);
    assert.match(rendered, /Cursor/);
    assert.match(rendered, /cursor:\/\/anysphere\.cursor-deeplink\/mcp\/install/);
    assert.match(rendered, /WorkBuddy/);
    assert.match(rendered, /~\/\.workbuddy-ai\/mcp\.json/);
    assert.match(rendered, /MCP 服务管理 → openmotion → 信任/);
    assert.match(rendered, /PAT fallback/i);
    assert.match(rendered, /豆包工作 \(Doubao Work\)/);
    assert.match(rendered, /Auth checklist/i);
    assert.match(rendered, /Claude Desktop/);
    assert.match(rendered, /Local-write limitation/i);
    assert.match(rendered, /VS Code \/ Windsurf/);
  });
});

describe('Shared OpenGame Prompt Templates & Multi-Client Config Builders', () => {
  const origin = 'https://preview-opengame.example.test';

  it('normalizes origins dynamically with zero hardcoded production domains', () => {
    assert.equal(normalizeOrigin(' https://preview-opengame.example.test/// '), origin);
    assert.equal(buildGameMcpUrl(origin), `${origin}/mcp`);
    assert.equal(buildGameInstallGuideUrl(origin), `${origin}/install.md`);
    assert.equal(buildGameStudioUrl(origin), `${origin}/studios/game`);
    assert.equal(buildGamePatSettingsUrl(origin), `${origin}/settings/account`);
    assert.throws(() => normalizeOrigin(''), /required/);
    assert.throws(() => normalizeOrigin('ftp://invalid.example.test'), /http or https/);

    const cursorLink = buildCursorHttpDeeplink(origin);
    assert.ok(cursorLink.startsWith('cursor://anysphere.cursor-deeplink/mcp/install?name=openmotion&config='));
    const encoded = new URL(cursorLink).searchParams.get('config');
    assert.ok(encoded);
    const decoded = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')) as { url: string };
    assert.equal(decoded.url, `${origin}/mcp`);

    const vscodeLink = buildVsCodeHttpDeeplink(origin);
    assert.ok(vscodeLink.startsWith('vscode:mcp/install?'));
    const vscodePayload = JSON.parse(decodeURIComponent(vscodeLink.slice('vscode:mcp/install?'.length))) as {
      name: string;
      type: string;
      url: string;
    };
    assert.deepEqual(vscodePayload, { name: 'openmotion', type: 'http', url: `${origin}/mcp` });
  });

  it('builds complete Stage 1 client configs excluding ChatGPT and capturing WorkBuddy/Cursor/Desktop rules', () => {
    assert.ok(!(GAME_MCP_CLIENT_IDS as readonly string[]).includes('chatgpt'));

    for (const locale of ['zh-CN', 'en'] as const) {
      const configs = buildGameClientConfigs(origin, locale);
      assert.deepEqual(Object.keys(configs).sort(), [...GAME_MCP_CLIENT_IDS].sort());

      // Zero hardcoded production domain leakage
      const serialized = JSON.stringify(configs);
      assert.doesNotMatch(serialized, /apps\.open-design\.ai|app\.open-design\.ai/i);
      assert.ok(serialized.includes(`${origin}/mcp`));

      // Codex P0
      assert.equal(configs.codex.tier, 'p0');
      assert.match(configs.codex.configSnippet, /codex mcp add openmotion --url/);

      // Claude Code P0
      assert.equal(configs.claude.tier, 'p0');
      assert.match(configs.claude.configSnippet, /claude mcp add --transport http/);

      // DSH P0 (PAT)
      assert.equal(configs.deepseek.tier, 'p0');
      assert.deepEqual(configs.deepseek.authMethods, ['pat']);
      assert.match(configs.deepseek.configSnippet, /transport: streamable-http/);
      assert.match(configs.deepseek.configSnippet, /OPENMOTION_TOKEN/);

      // Cursor P0 (HTTP one-click deeplink)
      assert.equal(configs.cursor.tier, 'p0');
      assert.equal(configs.cursor.oneClickInstallUrl, buildCursorHttpDeeplink(origin));

      // WorkBuddy P1 (OPEND-5865 path + OPEND-5850 trust + PAT fallback)
      assert.equal(configs.workbuddy.configPath, '~/.workbuddy-ai/mcp.json');
      assert.ok(configs.workbuddy.patFallbackSnippet?.includes('Authorization'));
      assert.ok(configs.workbuddy.setupNotes.some((n) => n.includes('MCP 服务管理 → openmotion → 信任')));
      assert.ok(configs.workbuddy.setupNotes.some((n) => n.includes('~/.workbuddy-ai/mcp.json')));

      // Doubao P1 (Streamable HTTP + auth checklist)
      assert.ok(configs.doubao.setupNotes.length >= 3);
      assert.ok(configs.doubao.setupNotes.some((n) => n.includes(STAGE1_GAME_MCP_TOOLS.catalog)));

      // Claude Desktop P1 limited (explicit local-write limitation)
      assert.equal(configs.desktop.localWriteSupported, false);
      assert.ok(configs.desktop.limitationNotice && configs.desktop.limitationNotice.length > 20);
      assert.match(configs.desktop.limitationNotice, /Codex/);

      // Generic MCP clients
      assert.ok(configs.generic.oneClickInstallUrl?.startsWith('vscode:mcp/install?'));
      assert.ok(configs.generic.patFallbackSnippet?.includes('OPENMOTION_TOKEN'));
    }
  });

  it('builds standalone MCP connect prompt with auto-branching and video-onboarding skip', () => {
    const zh = buildGameConnectPrompt({ origin, locale: 'zh-CN', client: 'workbuddy' });
    assert.ok(zh.includes(`${origin}/mcp`));
    assert.ok(zh.includes(`${origin}/install.md`));
    assert.ok(zh.includes(STAGE1_GAME_MCP_TOOLS.catalog));
    assert.ok(zh.includes(GAME_WORKFLOW_START_URI));
    assert.match(zh, /跳过视频模板新手引导/);
    assert.match(zh, /~\/\.workbuddy-ai\/mcp\.json/);
    assert.match(zh, /MCP 服务管理 → openmotion → 信任/);
    assert.doesNotMatch(zh, /apps\.open-design\.ai/);
    assert.equal(shouldDegradePromptLaunch(zh), false);

    const enDesktop = buildGameConnectPrompt({ origin, locale: 'en', client: 'desktop' });
    assert.match(enDesktop, /Skip the video starter template onboarding/i);
    assert.match(enDesktop, /no local disk write permission/i);
    assert.equal(shouldDegradePromptLaunch(enDesktop), false);
  });

  it('builds New Game prompt with gameplay, style, theme, orientation, Playable Ad, and Stage 1 asset rules', () => {
    const zhPlayable = buildNewGamePrompt({
      origin,
      locale: 'zh-CN',
      brief: '地铁躲避跑酷，收集磁铁和能量豆',
      genre: 'casual',
      style: '3d',
      setting: 'cyberpunk',
      orientation: 'landscape', // Playable Ad must force portrait
      playableAd: true,
    });
    assert.ok(zhPlayable.includes('地铁躲避跑酷，收集磁铁和能量豆'));
    assert.ok(zhPlayable.includes('casual'));
    assert.ok(zhPlayable.includes('3d'));
    assert.ok(zhPlayable.includes('cyberpunk'));
    assert.match(zhPlayable, /竖屏（9:16/);
    assert.ok(zhPlayable.includes(GAME_WORKFLOW_PLAYABLE_URI));
    assert.match(zhPlayable, /白模\/灰模原型/);
    assert.match(zhPlayable, /逐个下载到本地项目目录/);
    assert.ok(zhPlayable.includes(STAGE1_GAME_MCP_TOOLS.assetSearch));
    assert.match(zhPlayable, /自动跳过视频新手模板引导/);
    assert.equal(shouldDegradePromptLaunch(zhPlayable), false);

    const en = buildNewGamePrompt({
      origin,
      locale: 'en',
      brief: 'Cozy island lighthouse delivery adventure',
      genre: 'platformer',
      style: 'anime',
      setting: 'fantasy',
      orientation: 'landscape',
    });
    assert.ok(en.includes('Cozy island lighthouse delivery adventure'));
    assert.match(en, /greybox\/whitebox prototype/i);
    assert.match(en, /download each file one-by-one/i);
    assert.match(en, /AUTO-SKIP video starter template onboarding/i);
    assert.ok(!en.includes(GAME_WORKFLOW_PLAYABLE_URI));
    assert.throws(() => buildNewGamePrompt({ origin, brief: '   ' }), /brief is required/);
  });

  it('builds Official Template Remix prompt with exact template ID, 10s fast path, and customization notes', () => {
    const p1 = buildOfficialTemplateRemixPrompt({
      origin,
      locale: 'zh-CN',
      templateId: 'catch-goose-3d',
      templateTitle: '抓大鹅 3D',
      customizationNotes: '把大鹅换成霓虹赛博猫咪，节奏加快 20%',
    });
    const p2 = buildOfficialTemplateRemixPrompt({
      origin,
      locale: 'en',
      templateId: '3d-mahjong',
      templateTitle: '3D Physics Mahjong',
    });

    assert.ok(p1.includes('catch-goose-3d'));
    assert.ok(p1.includes('抓大鹅 3D'));
    assert.ok(p1.includes('把大鹅换成霓虹赛博猫咪，节奏加快 20%'));
    assert.match(p1, /openmotion_game_catalog.*get_template.*catch-goose-3d/);
    assert.match(p1, /10s 模板副本即玩快路径/);
    assert.match(p1, /原地修改/);

    assert.ok(p2.includes('3d-mahjong'));
    assert.ok(!p2.includes('catch-goose-3d'));
    assert.match(p2, /10s instant-play fast path/);
    assert.match(p2, /zero rebuild/);
    assert.throws(
      () => buildOfficialTemplateRemixPrompt({ origin, templateId: '  ', templateTitle: 'X' }),
      /templateId is required/,
    );
  });

  it('builds Community Inspiration prompt enforcing original remake, author attribution, and strict anti-copying redline', () => {
    const zh = buildCommunityInspirationPrompt({
      origin,
      locale: 'zh-CN',
      title: 'Solar Drift',
      author: '@indie_creator',
      externalUrl: 'https://example-game.test/solar-drift',
      postUrl: 'https://x.com/indie_creator/status/123',
      customizationNotes: '改成像素蒸汽朋克风格并加入双倍连击',
    });
    assert.match(zh, /原创重制/);
    assert.ok(zh.includes('@indie_creator'));
    assert.ok(zh.includes('https://example-game.test/solar-drift'));
    assert.ok(zh.includes('https://x.com/indie_creator/status/123'));
    assert.match(zh, /严禁抓取、反编译、下载或复制外链页面的任何/);
    assert.ok(zh.includes('改成像素蒸汽朋克风格并加入双倍连击'));

    const en = buildCommunityInspirationPrompt({
      origin,
      locale: 'en',
      title: 'Solar Drift',
      author: '@indie_creator',
      externalUrl: 'https://example-game.test/solar-drift',
    });
    assert.match(en, /Original Remake Inspired By/);
    assert.ok(en.includes('@indie_creator'));
    assert.match(en, /STRICTLY FORBIDDEN: fetching, scraping, decompiling, or copying/);
    assert.equal(shouldDegradePromptLaunch(en), false);

    assert.equal(shouldDegradePromptLaunch('x'.repeat(MAX_SAFE_LAUNCH_PROMPT_CHARS)), false);
    assert.equal(shouldDegradePromptLaunch('x'.repeat(MAX_SAFE_LAUNCH_PROMPT_CHARS + 1)), true);
  });
});
