// STUDIO_URL=http://127.0.0.1:5173 node studio/tests/e2e/explore-responsive.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { launchStudioChrome } from './chrome-executable.mjs';

const explore = new URL('/explore', process.env.STUDIO_URL);
const { browser } = await launchStudioChrome();
try {
  const page = await browser.newPage();
  page.on('pageerror', error => console.error(error.message));
  await page.evaluateOnNewDocument(() => {
    localStorage.setItem('motion.studio.locale', 'en');
    Date.now = () => Date.parse('2026-11-25T12:00:00+08:00');
  });
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  const items = Array.from({ length: 12 }, (_, i) => ({
    id: `work-${i}`, title: `Work ${i}`, kind: 'builtin', tags: [],
    description: 'A product reveal.', posterUrl: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==',
  }));
  const games = await Promise.all(['screw-puzzle', 'fruit-slash-frenzy', 'tile-stack', 'dream-kitchen-chef'].map(async id => {
    const metadata = new URL(`../../../templates/games/${id}/game.json`, import.meta.url);
    return { ...JSON.parse(await readFile(metadata, 'utf8')), source: 'template', cover: null };
  }));
  const responses = new Map([
    ['/motion-api/projects', { projects: [], sessions: [], activeId: null }],
    ['/motion-api/template-catalog', { items, next: null, catalogVersion: 'fixture' }],
    ['/motion-api/games', { games }],
    ['/motion-api/models/catalog', { models: [], defaults: {} }],
    ['/motion-api/models/status', { providers: [], routes: {} }],
  ]);
  await page.setRequestInterception(true);
  page.on('request', request => {
    const body = responses.get(new URL(request.url()).pathname);
    if (body) {
      void request.respond({ contentType: 'application/json', body: JSON.stringify(body) });
    } else void request.continue();
  });
  await page.goto(explore.href, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.om-explore-feed [data-template-id]').catch(async error => {
    throw new Error(`Explore did not load at ${page.url()}: ${(await page.$eval('body', body => body.innerText)).slice(0, 500)}`, { cause: error });
  });
  const templateShelf = '.om-explore-shelf[aria-label="Templates"]';
  for (const [width, columns] of [[1512, 4], [1280, 3], [1060, 3], [760, 2], [320, 1]]) {
    await page.setViewport({ width, height: 850 });
    for (const [section, rows] of [['.om-explore-feed', 2], [templateShelf, 2], ['[data-studio="image"]', 1]]) {
      const selector = `${section} .om-explore-grid-preview > .om-feed-group`;
      await page.$eval(selector, grid => grid.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await page.waitForFunction((selector, count) => document.querySelector(selector)?.childElementCount === count,
        { timeout: 5000 }, selector, rows * columns);
      const measured = await page.$eval(selector, grid => {
        const bounds = grid.getBoundingClientRect();
        const measuredRows = [];
        for (const card of grid.children) {
          const rect = card.getBoundingClientRect();
          if (!measuredRows.length || Math.abs(rect.top - measuredRows.at(-1)[0].top) >= 2) measuredRows.push([]);
          measuredRows.at(-1).push(rect);
        }
        return measuredRows.map(row => ({ count: row.length,
          full: Math.abs(row[0].left - bounds.left) < 2 && Math.abs(row.at(-1).right - bounds.right) < 2 }));
      });
      assert.deepEqual(measured, Array.from({ length: rows }, () => ({ count: columns, full: true })), `${section} at ${width}px`);
    }
    const geometry = await page.$eval(templateShelf, section => {
      const strip = section.querySelector('.om-shelf-toolbar .om-category-strip').getBoundingClientRect();
      const explore = section.closest('.om-explore');
      return { overflow: explore.scrollWidth > explore.clientWidth + 1, contained: strip.left >= 0 && strip.right <= innerWidth + 1 };
    });
    assert.deepEqual(geometry, { overflow: false, contained: true }, `Template shelf controls at ${width}px`);
    const hero = await page.$('.om-feature-carousel');
    const height = await hero.evaluate(element => element.getBoundingClientRect().height);
    for (const segment of await hero.$$('.om-media-segments button')) {
      await segment.click();
      assert.equal(await hero.evaluate(element => element.getBoundingClientRect().height), height, `Featured slide height at ${width}px`);
    }
  }
  const artwork = '.om-feature-slide[aria-hidden="false"] .om-feature-camera';
  assert.equal(await page.$eval(artwork, camera => getComputedStyle(camera).animationPlayState), 'paused');
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'no-preference' }]);
  await page.$eval('.om-media-segments [aria-current]', button => button.blur());
  await page.waitForFunction(selector => getComputedStyle(document.querySelector(selector)).animationPlayState === 'running', {}, artwork);
  await page.focus('.om-media-segments [aria-current]');
  assert.equal(await page.$eval(artwork, camera => getComputedStyle(camera).animationPlayState), 'paused');
  const leaderboard = '[aria-labelledby="explore-game-templates"] [role="tabpanel"]';
  await page.waitForSelector(`${leaderboard} .om-explore-grid-teaser[inert] .om-story-card`);
  await page.$eval(`${leaderboard} .om-explore-grid-action`, button => button.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await page.click(`${leaderboard} .om-explore-grid-action`);
  await page.waitForFunction(() => location.pathname === '/studios/game' && new URLSearchParams(location.search).get('view') === 'templates', { timeout: 5000 })
    .catch(async error => { throw new Error(`Game leaderboard opened ${page.url()}`, { cause: error }); });
} finally {
  await browser.close();
}
