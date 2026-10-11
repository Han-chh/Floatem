import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

// Local-only synchronization. Publishing either repository remains an agent task.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const check = args.includes('--check');
const value = (flag) => {
  const index = args.indexOf(flag);
  if (index < 0) return undefined;
  if (!args[index + 1] || args[index + 1].startsWith('--')) throw new Error(`Missing value for ${flag}`);
  return args[index + 1];
};
const allowed = new Set(['--check', '--website', '--app']);
for (let i = 0; i < args.length; i++) {
  if (!allowed.has(args[i])) throw new Error(`Unknown argument: ${args[i]}`);
  if (args[i] !== '--check') i++;
}
const website = resolve(value('--website') ?? resolve(root, 'website'));
const app = value('--app');
if (!app) throw new Error('Pass --app <built Floatem.app> to verify the actual bundle version before syncing.');
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
const metadata = JSON.parse(readFileSync(resolve(root, `docs/releases/v${pkg.version}.json`), 'utf8'));
if (metadata.version !== pkg.version || metadata.buildNumber !== pkg.buildNumber) {
  throw new Error('Release metadata does not match package.json.');
}
if (!/^\d{4}\.\d{2}\.\d{2}$/.test(metadata.date) || !metadata.notes?.length ||
    metadata.notes.some(note => typeof note.zh !== 'string' || !note.zh.trim() || typeof note.en !== 'string' || !note.en.trim())) {
  throw new Error('Release metadata requires a date and nonempty Chinese and English notes.');
}
const project = readFileSync(resolve(root, 'apps/mac-host/Floatem.xcodeproj/project.pbxproj'), 'utf8');
const versions = [...project.matchAll(/MARKETING_VERSION = ([^;]+);/g)].map(match => match[1]);
// Locate settings blocks to exclude the test bundle's independent build number.
const appBlocks = project.split('buildSettings = {').slice(1).map(block => block.split('};')[0]).filter(block => block.includes('MARKETING_VERSION'));
if (versions.length !== 4 || versions.some(version => version !== pkg.version) ||
    appBlocks.some(block => !block.includes(`CURRENT_PROJECT_VERSION = ${pkg.buildNumber};`))) {
  throw new Error('Main app and helper Debug/Release Xcode versions must match package.json.');
}
const frontend = JSON.parse(readFileSync(resolve(root, 'apps/frontend/package.json'), 'utf8'));
if (frontend.version !== pkg.version) throw new Error('Frontend package version does not match.');
const plist = resolve(app, 'Contents/Info.plist');
const extract = key => execFileSync('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', plist], { encoding: 'utf8' }).trim();
if (extract('CFBundleShortVersionString') !== pkg.version || extract('CFBundleVersion') !== String(pkg.buildNumber)) {
  throw new Error('Built app version does not match the release. Rebuild before syncing the website.');
}
if (!existsSync(resolve(website, '.git'))) throw new Error('Website must be a separate Git checkout.');
const websitePackagePath = resolve(website, 'package.json');
const websitePackage = JSON.parse(readFileSync(websitePackagePath, 'utf8'));
if (websitePackage.name !== 'floatem-website') throw new Error('Target is not the Floatem website.');
websitePackage.version = pkg.version;
const lockPath = resolve(website, 'package-lock.json');
const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
lock.version = pkg.version;
lock.packages[''].version = pkg.version;
const readmePath = resolve(website, 'README.md');
const readme = readFileSync(readmePath, 'utf8');
if (!/当前网站发布信息与 \*\*Floatem [^*]+\*\* 同步/.test(readme)) throw new Error('Website README release marker is missing.');
const expected = new Map([
  [resolve(website, 'src/content/release.json'), JSON.stringify(metadata, null, 2) + '\n'],
  [websitePackagePath, JSON.stringify(websitePackage, null, 2) + '\n'],
  [lockPath, JSON.stringify(lock, null, 2) + '\n'],
  [readmePath, readme.replace(/当前网站发布信息与 \*\*Floatem [^*]+\*\* 同步/, `当前网站发布信息与 **Floatem ${pkg.version} (build ${pkg.buildNumber})** 同步`)],
]);
const changed = [...expected].filter(([path, content]) => !existsSync(path) || readFileSync(path, 'utf8') !== content);
if (check && changed.length) {
  console.error('Website release information is out of sync:', changed.map(([path]) => path).join('\n'));
  process.exit(1);
}
if (!check) for (const [path, content] of changed) writeFileSync(path, content);
console.log(`Floatem ${pkg.version} (${pkg.buildNumber}): website release metadata ${check ? 'verified' : 'synchronized'}.`);
