/* ضبط versionCode/versionName في مشروع أندرويد المولّد */
import { readFileSync, writeFileSync } from 'node:fs';
const v = (process.argv[2] || '1.0.0').replace(/^v/, '');
const [maj, min, pat] = v.split('.').map((x) => parseInt(x, 10) || 0);
const code = maj * 10000 + min * 100 + pat;
const p = 'android/app/build.gradle';
let g = readFileSync(p, 'utf8');
g = g.replace(/versionCode\s+\d+/, `versionCode ${code}`);
g = g.replace(/versionName\s+"[^"]*"/, `versionName "${v}"`);
writeFileSync(p, g);
console.log(`android versionName=${v} versionCode=${code}`);
