import { readFile, readdir, stat } from 'node:fs/promises';
import { execFileSync, spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './release-config.mjs';
import { releaseVersion } from './release-lib.mjs';
import { validateVersions } from './release.mjs';
import { buildNativePackages } from './build-native-packages.mjs';

const TARGETS = new Map([
  ['x86_64-pc-windows-msvc', { bundles: 'nsis' }],
  ['x86_64-unknown-linux-gnu', { bundles: 'appimage,deb' }],
  ['aarch64-apple-darwin', { bundles: 'app,dmg' }],
  ['x86_64-apple-darwin', { bundles: 'app,dmg' }],
]);

function detectHostTarget() {
  if (process.platform === 'win32' && process.arch === 'x64') return 'x86_64-pc-windows-msvc';
  if (process.platform === 'linux' && process.arch === 'x64') return 'x86_64-unknown-linux-gnu';
  if (process.platform === 'darwin' && process.arch === 'arm64') return 'aarch64-apple-darwin';
  if (process.platform === 'darwin' && process.arch === 'x64') return 'x86_64-apple-darwin';
  throw new Error(`Unsupported host platform for local release builds: ${process.platform}/${process.arch}. Use --target with one of: ${[...TARGETS.keys()].join(', ')}`);
}

function parseArgs(argv) {
  let target;
  let skipInstall = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--skip-install') {
      skipInstall = true;
    } else if (arg === '--target') {
      target = argv[++i];
      if (!target) throw new Error('Missing value for --target');
    } else if (arg.startsWith('--target=')) {
      target = arg.slice('--target='.length);
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  const resolved = target || detectHostTarget();
  if (!TARGETS.has(resolved)) {
    throw new Error(`Unsupported target ${resolved}. Supported targets: ${[...TARGETS.keys()].join(', ')}`);
  }
  return { target: resolved, bundles: TARGETS.get(resolved).bundles, skipInstall };
}

function runChecked(command, args, options = {}) {
  const result = spawnSync(command, args, {
    stdio: 'inherit',
    shell: process.platform === 'win32' && command === 'pnpm',
    ...options,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed (exit ${result.status ?? 1}).`);
  }
}

function checkTools() {
  for (const command of ['node', 'pnpm', 'cargo', 'rustup']) {
    const result = spawnSync(command, ['--version'], {
      stdio: 'ignore',
      shell: process.platform === 'win32' && command === 'pnpm',
    });
    if (result.error || result.status !== 0) {
      throw new Error(`Missing ${command}. See docs/releases.md for release prerequisites.`);
    }
  }
}

async function main() {
  process.chdir(fileURLToPath(new URL('../', import.meta.url)));
  const { target, bundles, skipInstall } = parseArgs(process.argv.slice(2));
  checkTools();

  const version = releaseVersion(JSON.parse(await readFile(config.packageFile, 'utf8')).version);
  await validateVersions(version);

  if (!skipInstall) {
    runChecked('pnpm', ['--dir', 'desktopApp', 'install', '--frozen-lockfile']);
  }
  runChecked('rustup', ['target', 'add', target]);

  const signed = Boolean(process.env.TAURI_SIGNING_PRIVATE_KEY?.trim() && process.env.BITCHORD_UPDATER_PUBLIC_KEY?.trim());
  const configArgs = [];
  const stageEnv = { ...process.env };
  if (signed) {
    execFileSync(process.execPath, ['scripts/configure-release.mjs'], { stdio: 'inherit' });
    configArgs.push('--config', resolve('dist/release-config.json'));
  } else {
    console.warn('Warning: TAURI_SIGNING_PRIVATE_KEY or BITCHORD_UPDATER_PUBLIC_KEY is not set; building unsigned release packages without updater signatures.');
    stageEnv.RELEASE_UNSIGNED = 'true';
  }

  const status = await buildNativePackages(['--target', target, '--bundles', bundles, ...configArgs, '--', '--locked']);
  if (status !== 0) {
    throw new Error(`Native package build failed (exit ${status}).`);
  }

  if (target.includes('windows')) {
    const portableStatus = await buildNativePackages(['--target', target, '--no-bundle', ...configArgs,
      '--config', resolve('desktopApp/src-tauri/tauri.portable.conf.json'), '--', '--locked']);
    if (portableStatus !== 0) throw new Error(`Portable build failed (exit ${portableStatus}).`);
  }

  runChecked(process.execPath, ['scripts/package-release.mjs', 'stage', version, target], { env: stageEnv });

  const assetsDir = resolve('dist/release-assets');
  const entries = (await readdir(assetsDir)).sort();
  console.log(`Release ready: ${assetsDir}`);
  for (const name of entries) {
    const info = await stat(resolve(assetsDir, name));
    console.log(`  ${name} (${info.size} bytes)`);
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
