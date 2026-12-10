// Local fixture packaging only. This is intentionally not part of electron-builder,
// npm packaging, update feeds, or any desktop release workflow.
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const desktop = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
const output = process.argv[2];
if (process.env.MOTION_MIGRATION_DEMO !== '1' || process.platform !== 'darwin' ||
    process.arch !== 'arm64' || !output || !path.isAbsolute(output) || existsSync(output)) {
  throw new Error('Use a fresh absolute output directory for a local ARM migration demo.');
}
const app = path.join(output, 'OpenDesign.app');
const electron = realpathSync(path.resolve(path.dirname(require.resolve('electron/package.json')), 'dist/Electron.app'));
mkdirSync(output, { mode: 0o700 });
execFileSync('ditto', [electron, app]);
const resources = path.join(app, 'Contents', 'Resources', 'app');
mkdirSync(resources, { mode: 0o700 });
writeFileSync(path.join(resources, 'package.json'), JSON.stringify({
  name: 'openmotion-migration-demo',
  productName: 'OpenDesign Migration Demo',
  version: JSON.parse(readFileSync(path.join(desktop, 'package.json'), 'utf8')).version,
  main: 'main.mjs', type: 'module',
}));
// Bundle the maintained portable UI entry into the disposable result document.
// This renders without the server (including the failure result), and does not
// introduce another palette or require access from the opaque data: origin.
const design = path.resolve(desktop, '../packages/design-system');
const css = await build({
  entryPoints: [path.join(design, 'ui.css')], bundle: true, write: false,
  loader: { '.woff2': 'dataurl' }, minify: true,
});
const fontNotices = path.join(resources, 'font-notices');
mkdirSync(fontNotices);
for (const file of readdirSync(path.join(design, 'fonts'))) {
  if (file.endsWith('.txt')) copyFileSync(path.join(design, 'fonts', file), path.join(fontNotices, file));
}
await build({
  entryPoints: [path.join(desktop, 'src/migration-demo-main.ts')],
  outfile: path.join(resources, 'main.mjs'), bundle: true,
  platform: 'node', target: 'node22', format: 'esm', external: ['electron'],
  define: { __MIGRATION_DEMO_UI_CSS__: JSON.stringify(css.outputFiles[0].text) },
});
const plist = path.join(app, 'Contents', 'Info.plist');
for (const [key, value] of [
  ['CFBundleIdentifier', 'io.nexu.openmotion.desktop.migration-demo'],
  ['CFBundleName', 'OpenDesign Migration Demo'],
  ['CFBundleDisplayName', 'OpenDesign Migration Demo'],
]) {
  try {
    execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Set :' + key + ' ' + value, plist], { stdio: 'ignore' });
  } catch {
    execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Add :' + key + ' string ' + value, plist]);
  }
}
execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' });
execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' });
const zip = path.join(output, 'OpenDesign-migration-demo-arm64.zip');
execFileSync('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', app, zip]);
const digest = createHash('sha512').update(readFileSync(zip)).digest('hex');
writeFileSync(zip + '.sha512', digest + '\n');
console.log('Local demo ZIP: ' + zip);
