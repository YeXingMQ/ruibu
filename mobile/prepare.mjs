import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, copyFileSync, cpSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const mobile = dirname(fileURLToPath(import.meta.url));
const root = dirname(mobile);
const targets = {
  ios: {
    web: join(mobile, 'ios', 'Web'),
  },
  harmony: {
    web: join(mobile, 'harmony', 'entry', 'src', 'main', 'resources', 'rawfile', 'web'),
    icons: [
      join(mobile, 'harmony', 'AppScope', 'resources', 'base', 'media', 'app_icon.png'),
      join(mobile, 'harmony', 'entry', 'src', 'main', 'resources', 'base', 'media', 'launch_icon.png'),
    ],
  },
};

const selected = process.argv.slice(2);
if (!selected.length || selected.some(name => !Object.hasOwn(targets, name))) {
  throw new Error('Usage: node mobile/prepare.mjs ios [harmony]');
}

for (const name of selected) {
  const { web, icons: nativeIcons = [] } = targets[name];
  if (existsSync(web)) rmSync(web, { recursive: true });
  mkdirSync(web, { recursive: true });
  for (const folder of ['js', 'css', 'vendor']) {
    cpSync(join(root, folder), join(web, folder), { recursive: true });
  }
  const icons = readdirSync(root).filter(file => /^icon(?:-[\w-]+)?\.(png|svg)$/.test(file));
  for (const file of ['manifest.json', ...icons]) copyFileSync(join(root, file), join(web, file));
  for (const file of ['bridge.js', 'ai-endpoints.json']) copyFileSync(join(mobile, file), join(web, file));
  const appScript = '<script src="js/render.js"></script>';
  const index = readFileSync(join(root, 'index.html'), 'utf8');
  if (!index.includes(appScript)) throw new Error('Could not locate the shared app scripts');
  writeFileSync(join(web, 'index.html'), index.replace(appScript, '<script src="bridge.js"></script>\n' + appScript));
  for (const icon of nativeIcons) {
    mkdirSync(dirname(icon), { recursive: true });
    copyFileSync(join(root, 'icon-512.png'), icon);
  }
  console.log(`Prepared RUIBU assets for ${name}`);
}
