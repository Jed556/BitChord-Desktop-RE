import { readFile, writeFile, mkdir, cp, rm, readdir, stat } from 'node:fs/promises';
import { resolve, join, basename } from 'node:path';
import { execFileSync } from 'node:child_process';
import { config } from './release-config.mjs';
import { assetStem, cargoTargetDir, releaseVersion, mergeManifests, sha256, verifyUpdaterSignature } from './release-lib.mjs';

const [command, input, target] = process.argv.slice(2);
const version = releaseVersion(input);
const tag = `${config.tagPrefix}${version}`;
const stem = assetStem(version);
const repo = process.env.GITHUB_REPOSITORY || config.repository;
const destination = resolve('dist/release-assets');
await mkdir(destination, { recursive: true });

async function files(root) {
  const result = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) result.push(...await files(path));
    else if (entry.isFile()) result.push(path);
  }
  return result;
}

function windowsTarExe() {
  return join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
}

if (command === 'stage') {
  const targetDir = cargoTargetDir();
  const root = resolve(targetDir, target, 'release');
  const platformName = target.includes('windows') ? 'windows-x64' : target.includes('linux') ? 'linux-x64' : `macos-${target.startsWith('aarch64') ? 'arm64' : 'x64'}`;
  const bundleFiles = await files(join(root, 'bundle'));
  const suffixes = target.includes('windows') ? ['-setup.exe'] : target.includes('linux') ? ['.AppImage', '.deb'] : ['.dmg', '.app.tar.gz'];
  const unsigned = process.env.RELEASE_UNSIGNED === 'true';
  for (const suffix of suffixes) {
    const matches = bundleFiles.filter(path => path.endsWith(suffix));
    if (matches.length !== 1) throw new Error(`Expected one ${suffix} package, found ${matches.length}`);
    const path = matches[0];
    // macOS updater tarballs have identical source names for Intel and ARM.
    const assetName = `${stem}_${platformName}${suffix}`;
    const asset = join(destination, assetName);
    await cp(path, asset);
    if (suffix !== '.deb' && suffix !== '.dmg' && !unsigned) {
      const signature = (await readFile(`${path}.sig`, 'utf8')).trim();
      if (!signature) throw new Error(`Missing updater signature for ${path}`);
      await cp(`${path}.sig`, `${asset}.sig`);
      const platform = target.includes('windows') ? 'windows-x86_64' : target.includes('linux') ? 'linux-x86_64' : `darwin-${target.startsWith('aarch64') ? 'aarch64' : 'x86_64'}`;
      await writeFile(join(destination, `manifest-${platform}.json`), `${JSON.stringify({ version, platforms: {
        [platform]: { signature, url: `https://github.com/${repo}/releases/download/${tag}/${encodeURIComponent(assetName)}` },
      } }, null, 2)}\n`);
    }
  }
  if (target.includes('windows')) {
    const portable = resolve('dist/portable');
    await rm(portable, { recursive: true, force: true });
    await mkdir(portable, { recursive: true });
    await cp(join(root, `${config.binaryName} Portable.exe`), join(portable, `${config.binaryName}.exe`));
    await cp('LICENSE', join(portable, 'LICENSE.txt'));
    const archive = join(destination, `${stem}_windows-x64-portable.zip`);
    const tarExe = windowsTarExe();
    execFileSync(tarExe, ['-a', '-c', '-f', archive, '-C', portable, '.'], { stdio: 'inherit' });
    const listing = execFileSync(tarExe, ['-tf', archive], { encoding: 'utf8' })
      .split(/\r?\n/)
      .map(line => line.trim().replaceAll('\\', '/').replace(/^\.\//, ''))
      .filter(Boolean);
    for (const name of [`${config.binaryName}.exe`, 'LICENSE.txt']) {
      if (!listing.includes(name)) throw new Error(`Portable ZIP missing ${name}`);
    }
    if (!unsigned) {
      const cli = resolve(config.appPath, 'node_modules/@tauri-apps/cli/tauri.js');
      execFileSync(process.execPath, [cli, 'signer', 'sign', '--app-version', version, archive], { stdio: 'inherit' });
      const signature = (await readFile(`${archive}.sig`, 'utf8')).trim();
      if (!signature) throw new Error('Missing portable update signature');
      const platform = 'windows-x86_64-portable';
      const url = `https://github.com/${repo}/releases/download/${tag}/${encodeURIComponent(basename(archive))}`;
      await writeFile(join(destination, `manifest-${platform}.json`), `${JSON.stringify({
        version, platforms: { [platform]: { signature, url } },
      }, null, 2)}\n`);
    }
  }
} else if (command === 'collect') {
  const all = await files(resolve('dist/downloaded'));
  const manifestPaths = all.filter(path => /^manifest-.*\.json$/.test(basename(path)));
  const names = new Set();
  for (const path of all.filter(path => !manifestPaths.includes(path))) {
    const name = basename(path);
    if (names.has(name)) throw new Error(`Duplicate release asset: ${name}`);
    if (!(await stat(path)).size) throw new Error(`Empty asset: ${name}`);
    names.add(name);
    await cp(path, join(destination, name));
  }
  if (![...names].some(name => name.endsWith('-portable.zip'))) throw new Error('Missing portable package');
  if ([...names].filter(name => name.endsWith('.dmg')).length !== 2
    || ![...names].some(name => name.endsWith('.deb'))) throw new Error('Missing platform packages');
  const manifests = await Promise.all(manifestPaths.map(async path => JSON.parse(await readFile(path, 'utf8'))));
  const merged = mergeManifests(manifests, version, repo, names);
  if (!process.env.BITCHORD_UPDATER_PUBLIC_KEY) throw new Error('Missing updater public key');
  for (const entry of Object.values(merged.platforms)) {
    const name = decodeURIComponent(new URL(entry.url).pathname.split('/').at(-1));
    verifyUpdaterSignature(await readFile(join(destination, name)), entry.signature, process.env.BITCHORD_UPDATER_PUBLIC_KEY);
  }
  merged.notes = await readFile('RELEASE.md', 'utf8');
  await writeFile(join(destination, 'latest.json'), `${JSON.stringify(merged, null, 2)}\n`);
  await cp('RELEASE.md', join(destination, 'RELEASE.md'));
  const checksums = [];
  for (const name of (await readdir(destination)).sort()) {
    if (name !== 'checksums.txt') checksums.push(`${sha256(await readFile(join(destination, name)))}  ${name}`);
  }
  await writeFile(join(destination, 'checksums.txt'), `${checksums.join('\n')}\n`);
} else throw new Error('Usage: node scripts/package-release.mjs <stage|collect> <version> [rust-target]');
