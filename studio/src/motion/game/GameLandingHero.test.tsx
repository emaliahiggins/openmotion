// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../i18n/I18n';
import { setCloudFeatureOverridesForTest } from '../../utils/cloudFeatures';
import { setCachedCloudDisklessMode } from '../../utils/cloudRuntime';
import { GameStudio } from './GameStudio';

let host: HTMLDivElement;
let root: Root | undefined;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  setCachedCloudDisklessMode(true);
  setCloudFeatureOverridesForTest({ gameStudio: true, cloudHostedGames: false });
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ games: [] })));
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  host.remove();
  document.body.innerHTML = '';
  setCloudFeatureOverridesForTest(null);
  setCachedCloudDisklessMode(null);
  history.replaceState(null, '', '/');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function mount(locale: 'en' | 'zh-CN' = 'en') {
  await act(async () => {
    root!.render(
      <I18nProvider initialLocale={locale}>
        <div data-motion-studio="">
          <GameStudio onExplore={vi.fn()} onOpenMcp={vi.fn()} />
        </div>
      </I18nProvider>,
    );
  });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
}

const landing = () => document.querySelector<HTMLElement>('.om-game-landing')!;
const modeOption = (label: string) => [...landing().querySelectorAll<HTMLButtonElement>('.om-sa-game-mode-option')]
  .find(button => button.textContent === label)!;
const heroComposer = () => document.querySelector<HTMLElement>('.om-game-hero .om-game-composer')!;
const ratio = (label: string) => [...heroComposer().querySelectorAll<HTMLButtonElement>('.om-game-ratio-option')]
  .find(button => button.textContent === label)!;

describe('Game Studio landing hero (ported from OpenGame)', () => {
  it('starts on money-making games and drives the brief format from the mode switch', async () => {
    await mount();

    expect(landing().dataset.gameTheme).toBe('money');
    expect(landing().querySelector('h2')?.textContent).toBe('Build games. Turn play into pay.');
    expect(modeOption('Playable ad').getAttribute('aria-checked')).toBe('true');
    expect(ratio('Portrait').getAttribute('aria-checked')).toBe('true');
    // The landing switch replaces the composer's own playable-ad switch while the hero is on screen.
    expect(heroComposer().textContent).not.toContain('Playable ad');
    // The genre figures replace the composer's genre picker on the landing.
    expect(heroComposer().querySelector('.om-game-options')).toBeNull();

    await act(async () => modeOption('Viral game').click());
    expect(landing().dataset.gameTheme).toBe('epic');
    expect(landing().querySelector('h2')?.textContent).toBe('Make your next viral game.');

    await act(async () => ratio('Landscape').click());
    expect(landing().dataset.gameTheme).toBe('epic');

    await act(async () => modeOption('Playable ad').click());
    expect(landing().dataset.gameTheme).toBe('money');
    expect(ratio('Portrait').getAttribute('aria-checked')).toBe('true');
  });

  it('sets the brief genre from the figure strip', async () => {
    await mount();
    const racing = landing().querySelector<HTMLButtonElement>('.om-sa-game-genre-card[data-genre="racing"]')!;
    await act(async () => racing.click());
    expect(racing.getAttribute('aria-pressed')).toBe('true');
    expect(heroComposer().querySelector('.om-game-chip[data-active="true"]')?.textContent).toContain('Racing');
  });

  it('features the five main publish platforms in the targets tray', async () => {
    await mount();
    const featured = [...landing().querySelectorAll('.om-game-targets-featured [role="img"]')].map(item => item.getAttribute('aria-label'));
    expect(featured).toEqual(['WeChat Mini Game', 'Douyin Mini Game', 'QQ Mini Game', 'TapTap', 'Xiaohongshu Mini Tool']);
  });

  it('labels the docked playable-ad switch like the landing switch', async () => {
    await mount('zh-CN');
    const landingLabel = document.querySelector('.om-sa-game-mode-option[aria-checked="true"]')?.textContent;
    const dockLabel = document.querySelector('.om-game-dock .om-game-switch')?.textContent;
    expect(landingLabel).toBe('赚钱游戏');
    expect(dockLabel).toBe(landingLabel);
  });
});
