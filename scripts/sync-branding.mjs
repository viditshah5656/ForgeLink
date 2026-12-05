import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import pngToIco from 'png-to-ico';
import { prepareChatGptIcon } from './prepare-chatgpt-icon.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const branding = JSON.parse(await fs.readFile(path.join(root, 'branding.json'), 'utf8'));
const sourcePath = path.join(root, branding.logoSource || 'logo.png');
const normalizedLogo = await sharp(sourcePath)
  .resize(1024, 1024, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
  .png({ compressionLevel: 9 })
  .toBuffer();

await fs.writeFile(sourcePath, normalizedLogo);

const packagePath = path.join(root, 'package.json');
const pkg = JSON.parse(await fs.readFile(packagePath, 'utf8'));
pkg.name = branding.executableName.toLowerCase();
pkg.productName = branding.productName;
pkg.description = branding.description;
pkg.author = branding.developer;
pkg.version = branding.version;
await fs.writeFile(packagePath, JSON.stringify(pkg, null, 2) + '\n');

const destinations = [
  path.join(root, 'web', 'assets', branding.logoAsset),
  path.join(root, 'setup-web', branding.logoAsset),
  path.join(root, 'desktop', 'renderer', 'public', 'logo.png'),
];
for (const destination of destinations) {
  await fs.mkdir(path.dirname(destination), { recursive: true });
  await fs.writeFile(destination, normalizedLogo);
}

const chatgptIcon = await prepareChatGptIcon();

async function buildIconSet(directory) {
  await fs.mkdir(directory, { recursive: true });
  const renderPng = async (size) => sharp(normalizedLogo)
    .resize(size, size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png({ compressionLevel: 9, palette: true, quality: 90 })
    .toBuffer();

  const [favicon, appleTouch, pwa192, pwa512] = await Promise.all([
    renderPng(32),
    renderPng(180),
    renderPng(192),
    renderPng(512),
  ]);
  const ico = await pngToIco(await Promise.all([16, 32, 48].map(renderPng)));

  await Promise.all([
    fs.writeFile(path.join(directory, 'favicon.png'), favicon),
    fs.writeFile(path.join(directory, 'favicon.ico'), ico),
    fs.writeFile(path.join(directory, 'apple-touch-icon.png'), appleTouch),
    fs.writeFile(path.join(directory, 'pwa-192.png'), pwa192),
    fs.writeFile(path.join(directory, 'pwa-512.png'), pwa512),
  ]);

  const manifest = {
    name: branding.productName || branding.name,
    short_name: branding.name || 'ForgeLink',
    description: branding.shortDescription || branding.description,
    start_url: '../',
    scope: '../',
    display: 'standalone',
    background_color: '#0b0b10',
    theme_color: '#171a2b',
    icons: [
      { src: 'pwa-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: 'pwa-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
    ],
  };
  await fs.writeFile(path.join(directory, 'manifest.webmanifest'), JSON.stringify(manifest, null, 2) + '\n');
  return { directory, iconBytes: { favicon: favicon.length, ico: ico.length, appleTouch: appleTouch.length, pwa192: pwa192.length, pwa512: pwa512.length } };
}

const iconDestinations = [
  path.join(root, 'web', 'assets'),
  path.join(root, 'setup-web', 'assets'),
  path.join(root, 'desktop', 'renderer', 'public', 'assets'),
];
const iconSets = [];
for (const directory of iconDestinations) iconSets.push(await buildIconSet(directory));

console.log(JSON.stringify({
  product: branding.productName,
  developer: branding.developer,
  logo: sourcePath,
  pngBytes: normalizedLogo.length,
  chatgptIcon,
  destinations,
  iconSets,
}, null, 2));
