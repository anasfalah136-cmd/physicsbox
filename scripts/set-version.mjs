/* ضبط رقم الإصدار في ملفات الويب قبل البناء
   الاستخدام: node scripts/set-version.mjs [version] [owner/repo] */
import { readFileSync, writeFileSync } from 'node:fs';

const argVer = (process.argv[2] || '').replace(/^v/, '').trim();
const repo = (process.argv[3] || '').trim();
const read = (p) => readFileSync(p, 'utf8');
const write = (p, s) => writeFileSync(p, s);

const pkg = JSON.parse(read('package.json'));
const version = /^\d+\.\d+\.\d+$/.test(argVer) ? argVer : pkg.version;
pkg.version = version;
write('package.json', JSON.stringify(pkg, null, 2) + '\n');

const repoSlug = repo || (read('www/js/version.js').match(/repo:\s*"([^"]+)"/) || [])[1] || '';
write('www/js/version.js', `/* يُحدَّث تلقائيًا بواسطة workflow عند كل إصدار */\nwindow.PB_BUILD = { version: "${version}", repo: "${repoSlug}" };\n`);

let sw = read('www/sw.js');
sw = sw.replace(/pb-shell-[\d.]+/, `pb-shell-${version}`);
write('www/sw.js', sw);

if (process.env.GITHUB_OUTPUT) {
  writeFileSync(process.env.GITHUB_OUTPUT, `version=${version}\n`, { flag: 'a' });
}
console.log(`version=${version} repo=${repoSlug}`);
