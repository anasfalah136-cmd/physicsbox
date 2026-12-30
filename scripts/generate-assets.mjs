/* توليد أيقونات التطبيق وشاشة البداية من assets/icon.svg */
import sharp from 'sharp';
import { readFileSync, mkdirSync } from 'node:fs';

const svg = readFileSync(new URL('../assets/icon.svg', import.meta.url));
const BG = '#0A0E1A';
mkdirSync(new URL('../assets/', import.meta.url), { recursive: true });
mkdirSync(new URL('../www/icons/', import.meta.url), { recursive: true });
const out = (p) => new URL('../' + p, import.meta.url).pathname;

const icon1024 = await sharp(svg, { density: 300 }).resize(1024, 1024).png().toBuffer();
await sharp(icon1024).toFile(out('assets/icon.png'));

const logo768 = await sharp(svg, { density: 300 }).resize(768, 768).png().toBuffer();
await sharp({ create: { width: 2732, height: 2732, channels: 4, background: BG } })
  .composite([{ input: logo768, gravity: 'center' }])
  .png().toFile(out('assets/splash.png'));

for (const size of [192, 512, 180]) {
  await sharp(svg, { density: 300 }).resize(size, size).png().toFile(out(`www/icons/icon-${size}.png`));
}
console.log('assets generated: icon.png, splash.png, www/icons/*');
