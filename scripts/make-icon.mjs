// Draws the app icon (mac-app-assets/icon.svg -> AppIcon.icns, web/icon.svg). The results are committed, so this only
// runs when the design changes. Needs Playwright (not a dependency of the hub):  node scripts/make-icon.mjs
import { writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';

const root = resolve(import.meta.dirname, '..');
const out = resolve(root, 'mac-app-assets');
mkdirSync(out, { recursive: true });

// Two broken rings around a bright core: a small "heads-up display".
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1c2757"/><stop offset="1" stop-color="#0a0f22"/></linearGradient>
    <linearGradient id="shine" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0.14"/><stop offset="0.5" stop-color="#fff" stop-opacity="0"/></linearGradient>
    <radialGradient id="core" cx="0.5" cy="0.45" r="0.6"><stop offset="0" stop-color="#e6fbff"/><stop offset="0.55" stop-color="#6fdcff"/><stop offset="1" stop-color="#2f8cff"/></radialGradient>
    <filter id="glow" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="14"/></filter>
  </defs>
  <rect x="100" y="100" width="824" height="824" rx="185" fill="url(#bg)"/>
  <rect x="100" y="100" width="824" height="824" rx="185" fill="url(#shine)"/>
  <g transform="rotate(-70 512 512)" fill="none" stroke-linecap="round">
    <circle cx="512" cy="512" r="290" stroke="#4fd1ff" stroke-opacity="0.45" stroke-width="40" stroke-dasharray="1180 642" filter="url(#glow)"/>
    <circle cx="512" cy="512" r="290" stroke="#4fd1ff" stroke-width="30" stroke-dasharray="1180 642"/>
  </g>
  <g transform="rotate(110 512 512)" fill="none" stroke-linecap="round">
    <circle cx="512" cy="512" r="190" stroke="#8aa9ff" stroke-width="28" stroke-dasharray="720 474"/>
  </g>
  <circle cx="512" cy="512" r="96" fill="#4fd1ff" opacity="0.5" filter="url(#glow)"/>
  <circle cx="512" cy="512" r="74" fill="url(#core)"/>
</svg>
`;
writeFileSync(resolve(out, 'icon.svg'), svg);
mkdirSync(resolve(root, 'web'), { recursive: true });
copyFileSync(resolve(out, 'icon.svg'), resolve(root, 'web/icon.svg'));

const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch();
const png = async size => {
  const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg.replace('width="1024" height="1024"', `width="${size}" height="${size}"`)}</body></html>`);
  const buf = await page.screenshot({ omitBackground: true, type: 'png' });
  await page.close();
  return buf;
};
const chunks = [['icp4', 16], ['icp5', 32], ['icp6', 64], ['ic07', 128], ['ic08', 256], ['ic09', 512], ['ic10', 1024], ['ic11', 32], ['ic12', 64], ['ic13', 256], ['ic14', 512]];
const parts = [];
for (const [type, size] of chunks) {
  const data = await png(size);
  const head = Buffer.alloc(8);
  head.write(type, 0, 'ascii');
  head.writeUInt32BE(8 + data.length, 4);
  parts.push(head, data);
}
await browser.close();
const body = Buffer.concat(parts);
const header = Buffer.alloc(8);
header.write('icns', 0, 'ascii');
header.writeUInt32BE(8 + body.length, 4);
writeFileSync(resolve(out, 'AppIcon.icns'), Buffer.concat([header, body]));
console.log('wrote', resolve(out, 'AppIcon.icns'));
