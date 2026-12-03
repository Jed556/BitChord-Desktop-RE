import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, cpSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';
import { generateKeyPairSync, sign, createHash } from 'node:crypto';
import { config, versionFiles } from '../scripts/release-config.mjs';
import {
  assetStem,
  releaseVersion,
  compareReleaseVersions,
  nextReleaseVersion,
  replaceCargoVersion,
  renderNotes,
  mergeManifests,
  platforms,
  sha256,
  verifyUpdaterSignature,
} from '../scripts/release-lib.mjs';

test('native package workflow removes empty Apple credentials and preserves signing keys and platform arguments', t => {
  let bash = 'bash';
  if (process.platform === 'win32') {
    const git = spawnSync('git', ['--exec-path'], { encoding: 'utf8' });
    const gitRoot = git.status === 0 ? resolve(git.stdout.trim(), '../../..') : '';
    bash = gitRoot && [join(gitRoot, 'bin/bash.exe'), join(gitRoot, 'usr/bin/bash.exe')].find(existsSync);
  }
  if (!bash || spawnSync(bash, ['--version']).status !== 0) {
    t.skip('Requires Bash (Git for Windows Bash on Windows) to exercise the workflow shell.');
    return;
  }
  const workflow = readFileSync(new URL('../.github/workflows/desktop-release.yml', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const step = workflow.split('      - name: Build native packages\n')[1]?.split('\n      - ')[0];
  const run = step?.match(/        run: \|\n([\s\S]*)/)?.[1].replace(/^          /gm, '');
  assert.ok(run, 'Native package build shell must exist in the release workflow');
  const apple = ['APPLE_CERTIFICATE', 'APPLE_CERTIFICATE_PASSWORD', 'APPLE_SIGNING_IDENTITY', 'APPLE_ID', 'APPLE_PASSWORD', 'APPLE_TEAM_ID'];
  const tauri = {
    TAURI_SIGNING_PRIVATE_KEY: 'test updater key',
    TAURI_SIGNING_PRIVATE_KEY_PASSWORD: 'test updater password',
    BITCHORD_UPDATER_PUBLIC_KEY: 'test updater public key',
  };
  const names = [...apple, ...Object.keys(tauri)];
  const inspect = `const names = ${JSON.stringify(names)}; console.log(JSON.stringify({ env: Object.fromEntries(names.filter(name => Object.hasOwn(process.env, name)).map(name => [name, process.env[name]])), args: process.argv.slice(1) }));`;
  const script = `node() { "$AMP_TEST_NODE" -e '${inspect}' "$@"; }\n${run}`;
  const empty = Object.fromEntries(apple.map(name => [name, '']));
  const configured = Object.fromEntries(apple.map(name => [name, `test ${name} $value !`]));
  const pwdResult = spawnSync(bash, ['--noprofile', '--norc', '-c', 'pwd'], { encoding: 'utf8' });
  assert.equal(pwdResult.status, 0, pwdResult.stderr);
  const bashPwd = pwdResult.stdout.trim();
  for (const [os, target, bundles, credentials] of [
    ['macOS', 'aarch64-apple-darwin', 'app,dmg', empty],
    ['macOS', 'x86_64-apple-darwin', 'app,dmg', {}],
    ['macOS', 'aarch64-apple-darwin', 'app,dmg', configured],
    ['Linux', 'x86_64-unknown-linux-gnu', 'appimage,deb', empty],
    ['Windows', 'x86_64-pc-windows-msvc', 'nsis', empty],
  ]) {
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !names.includes(name.toUpperCase()) && name.toUpperCase() !== 'BASH_ENV'));
    const result = spawnSync(bash, ['--noprofile', '--norc', '-s'], {
      input: script, encoding: 'utf8', env: {
        ...env, ...tauri, ...credentials, RUNNER_OS: os, TARGET: target, BUNDLES: bundles,
        AMP_TEST_NODE: process.execPath.replaceAll('\\', '/'), MSYS2_ARG_CONV_EXCL: '*',
      },
    });
    assert.equal(result.status, 0, `${os}: ${result.error || result.stderr}`);
    const observed = JSON.parse(result.stdout);
    assert.deepEqual(observed.env, { ...tauri, ...(os === 'macOS' && credentials === empty ? {} : credentials) }, os);
    assert.deepEqual(observed.args, [
      'scripts/build-native-packages.mjs', '--target', target, '--bundles', bundles, '--config', `${bashPwd}/dist/release-config.json`,
      ...(os === 'Windows' ? ['--config', `${bashPwd}/dist/signing.json`] : []), '--', '--locked',
    ], os);
  }
});

test('release versions support app versions below 8 and reject ambiguous tags or command-like input', () => {
  for (const value of ['0.1.0', '1.9.1', `${config.tagPrefix}1.9.1`, 'v1.9.1', '1.9.1-beta', '1.9.1-beta.2']) {
    assert.equal(releaseVersion(value), value.replace(new RegExp(`^${config.tagPrefix}`), '').replace(/^v/, ''));
  }
  for (const value of ['01.0.0', '1.01.0', '1.0.0-01', '1.0.0+build', '1.9', '--help', '1.9.1;echo bad', '']) {
    assert.throws(() => releaseVersion(value));
  }
});

test('automatic versions select the largest conventional bump and reset lower version components', () => {
  const cases = [
    [['fix: repair playback'], '1.9.2'],
    [['fix(playback): restore held notes (#42)'], '1.9.2'],
    [['perf: reduce latency'], '1.9.2'],
    [['ref: simplify playback'], '1.9.2'],
    [['refactor(core): simplify playback'], '1.9.2'],
    [['ui: improve settings'], '1.9.2'],
    [['feat: add automix'], '1.10.0'],
    [['feat(automix): add analysis', 'fix: repair playback'], '1.10.0'],
    [['fix: repair playback', 'feat(automix): add analysis'], '1.10.0'],
    [['fix!: replace timing API'], '2.0.0'],
    [['feat(core)!: replace timing API'], '2.0.0'],
    [['chore!: remove obsolete support', 'feat: add automix'], '2.0.0'],
    [['refactor: replace API\n\nBREAKING CHANGE: callers must pass a device'], '2.0.0'],
    [['docs: change supported platforms\r\n\r\nBREAKING-CHANGE: remove an obsolete platform'], '2.0.0'],
    [[], null],
    [['docs: update readme', 'chore: maintenance', 'deps: update dependencies', 'ci: update workflow', 'test: cover playback'], null],
    [['Merge pull request #42\n\nfeat: add automix'], null],
    [['chore: document the feat: and fix: prefixes'], null],
    [['feat: ', 'unprefixed message', 'fix this: message'], null],
    [['fix: explain BREAKING CHANGE: in a tooltip'], '1.9.2'],
  ];
  for (const [messages, expected] of cases) {
    assert.equal(nextReleaseVersion(`${config.tagPrefix}1.9.1`, messages), expected, JSON.stringify(messages));
  }
  assert.equal(nextReleaseVersion('1.9.9007199254740992', ['fix: repair playback']), '1.9.9007199254740993');
});

function releaseRepository(t, version = '1.9.1') {
  const directory = mkdtempSync(join(tmpdir(), 'bitchord-release-test-'));
  t.after(() => {
    assert.ok(resolve(directory).startsWith(`${resolve(tmpdir())}\\bitchord-release-test-`) || resolve(directory).startsWith(`${resolve(tmpdir())}/bitchord-release-test-`));
    rmSync(directory, { recursive: true, force: true });
  });
  mkdirSync(join(directory, 'scripts'));
  mkdirSync(join(directory, 'desktopApp/src-tauri'), { recursive: true });
  mkdirSync(join(directory, 'dist'));
  for (const name of ['release.mjs', 'release-lib.mjs', 'release-config.mjs']) {
    cpSync(new URL(`../scripts/${name}`, import.meta.url), join(directory, 'scripts', name));
  }
  writeFileSync(join(directory, '.gitignore'), 'dist/\n');
  writeFileSync(join(directory, 'desktopApp/package.json'), JSON.stringify({ version }));
  writeFileSync(join(directory, 'desktopApp/src-tauri/tauri.conf.json'), JSON.stringify({ version }));
  writeFileSync(join(directory, 'desktopApp/src-tauri/Cargo.toml'), `[package]\nname = "${config.cargoPackage}"\nversion = "${version}"\n`);
  writeFileSync(join(directory, 'desktopApp/src-tauri/Cargo.lock'), `version = 4\n\n[[package]]\nname = "unrelated-core"\nversion = "0.1.0"\n\n[[package]]\nname = "${config.cargoPackage}"\nversion = "${version}"\n`);
  writeFileSync(join(directory, 'RELEASE.md'), `<!-- release-prepared: ${config.tagPrefix}${version} -->\n`);
  const git = (...args) => execFileSync('git', args, { cwd: directory, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git('init', '-b', 'main'); git('config', 'user.name', 'Test'); git('config', 'user.email', 'test@example.com');
  git('add', '.'); git('commit', '-m', 'feat: initial desktop release');
  const runWithEnv = (env, ...args) => spawnSync(process.execPath, ['scripts/release.mjs', ...args], {
    cwd: directory, encoding: 'utf8', env: {
      ...process.env, GITHUB_TOKEN: '', GITHUB_REPOSITORY: config.repository, BUILD_ONLY: 'true', SOURCE_BRANCH: 'main',
      GITHUB_OUTPUT: join(directory, 'dist/github-output'),
      BETA_RELEASE: '', ...env,
    },
  });
  const run = (...args) => runWithEnv({}, ...args);
  const beta = (...args) => runWithEnv({ BETA_RELEASE: 'true' }, ...args);
  return { directory, git, run, beta };
}

test('first automatic release uses the configured version and ignores upstream and unrelated tags', t => {
  const { git, run } = releaseRepository(t, '1.9.1-beta');
  git('tag', 'v1.9.1', git('commit-tree', 'HEAD^{tree}', '-m', 'Upstream Android release'));
  git('tag', `${config.tagPrefix}99.0.0`, git('commit-tree', 'HEAD^{tree}', '-m', 'Unrelated history'));
  git('commit', '--allow-empty', '-m', 'feat!: major desktop update');
  for (const args of [['next-version'], ['next-version', ''], ['next-version', 'auto']]) {
    const result = run(...args);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), '1.9.1');
  }
  assert.equal(git('status', '--porcelain'), '');
});

test('automatic version uses only unreleased commits and keeps beta commits in the stable range', t => {
  const { git, run } = releaseRepository(t);
  git('tag', `${config.tagPrefix}1.9.1`);
  git('tag', 'android-v9.9.9');
  git('tag', `${config.tagPrefix}99.0.0`, git('commit-tree', 'HEAD^{tree}', '-m', 'Unrelated history'));
  const check = version => {
    const result = run('next-version');
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), version);
  };
  check('1.9.1');
  git('commit', '--allow-empty', '-m', 'fix(playback): restore audio output');
  check('1.9.2');
  git('commit', '--allow-empty', '-m', 'feat(settings): expose equalizer preset');
  git('tag', `${config.tagPrefix}1.10.0-beta`);
  git('commit', '--allow-empty', '-m', 'fix: beta regression');
  check('1.10.0');
  git('commit', '--allow-empty', '-m', 'refactor(core): replace timing API', '-m', 'BREAKING CHANGE: callers must pass a device');
  check('2.0.0');
  assert.equal(git('status', '--porcelain'), '');
});

test('stable baseline is ordered numerically and ignores malformed stable tags', t => {
  const { git, run } = releaseRepository(t);
  git('tag', `${config.tagPrefix}1.9.9`);
  git('commit', '--allow-empty', '-m', 'feat!: already released breaking change');
  git('tag', `${config.tagPrefix}1.10.0`);
  git('commit', '--allow-empty', '-m', 'fix: latest patch');
  git('tag', `${config.tagPrefix}09.0.0`);
  const result = run('next-version');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), '1.10.1');
});

test('beta checkbox appends -beta, reuses tagged commits, rejects collisions on the same version, and promotes to stable', t => {
  const { git, run, beta } = releaseRepository(t);
  git('tag', `${config.tagPrefix}1.9.1`);
  const released = beta('next-version');
  assert.notEqual(released.status, 0);
  assert.match(released.stderr, /No unreleased changes after stable release/);
  git('commit', '--allow-empty', '-m', 'feat: add equalizer');
  const check = (version, command = beta) => {
    const result = command('next-version');
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), version);
  };
  check('1.10.0-beta');
  git('tag', `${config.tagPrefix}1.10.0-beta`);
  check('1.10.0-beta');
  git('commit', '--allow-empty', '-m', 'fix: beta regression');
  const collided = beta('next-version');
  assert.notEqual(collided.status, 0);
  assert.match(collided.stderr, /Beta tag v1\.10\.0-beta already exists/);
  check('1.10.0', run);
  git('commit', '--allow-empty', '-m', 'feat!: replace device API');
  check('2.0.0-beta');
});

test('first beta release, explicit overrides and validation respect the beta checkbox', t => {
  const { git, run, beta } = releaseRepository(t, '1.9.1');
  const check = (version, ...args) => {
    const result = beta('next-version', ...args);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), version);
  };
  check('1.9.1-beta');
  git('tag', `${config.tagPrefix}1.9.1-beta`);
  check('1.9.1-beta');
  git('commit', '--allow-empty', '-m', 'fix: initial beta regression');
  const collided = beta('next-version');
  assert.notEqual(collided.status, 0);
  assert.match(collided.stderr, /Beta tag v1\.9\.1-beta already exists/);
  check('1.11.0-beta', '1.11.0');
  check('1.11.0-beta', '1.11.0-beta');
  assert.notEqual(beta('next-version', '1.11.0-beta.2').status, 0);
  assert.notEqual(beta('next-version', '1.11.0-rc.1').status, 0);
  const rc = run('next-version', '1.11.0-rc.1');
  assert.equal(rc.status, 0, rc.stderr);
  assert.equal(rc.stdout.trim(), '1.11.0-rc.1');
  assert.equal(beta('validate', '1.9.1').status, 0, 'Validation must not reinterpret an existing tag as a beta');
  assert.equal(git('status', '--porcelain'), '');
});

test('beta retries at the original source commit reuse the bot release tag', t => {
  const { git, beta } = releaseRepository(t);
  git('tag', `${config.tagPrefix}1.9.1`);
  git('commit', '--allow-empty', '-m', 'feat: add equalizer');
  const source = git('rev-parse', 'HEAD');
  git('commit', '--allow-empty', '-m', `chore(release): ${config.tagPrefix}1.10.0-beta`);
  git('tag', '-a', `${config.tagPrefix}1.10.0-beta`, '-m', `Release ${config.tagPrefix}1.10.0-beta`);
  git('checkout', '--detach', source);
  const result = beta('next-version');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), '1.10.0-beta');
});

test('maintenance-only history stops automatic preparation before changing files and allows an override', t => {
  const { git, run } = releaseRepository(t);
  git('tag', `${config.tagPrefix}1.9.1`);
  git('commit', '--allow-empty', '-m', 'docs: update readme');
  const result = run('prepare', 'auto');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /No release-worthy commits since v1\.9\.1/);
  assert.equal(git('status', '--porcelain'), '');
  const override = run('next-version', '1.10.0-beta.1');
  assert.equal(override.status, 0, override.stderr);
  assert.equal(override.stdout.trim(), '1.10.0-beta.1');
  assert.equal(run('validate').status, 0, 'Validation without a version must use desktopApp/package.json, not infer a release');
});

for (const isBeta of [false, true]) test(`build-only automatic ${isBeta ? 'beta' : 'stable'} preparation synchronizes files and outputs, and tagged reruns reuse the release`, t => {
  const { directory, git, run, beta } = releaseRepository(t);
  const version = isBeta ? '1.10.0-beta' : '1.10.0';
  writeFileSync(join(directory, 'dist/mock-cliff.mjs'), `
    import childProcess from 'node:child_process';
    import { syncBuiltinESMExports } from 'node:module';
    const original = childProcess.execFileSync;
    childProcess.execFileSync = (command, args, options) => {
      if (command === process.env.GIT_CLIFF_BIN) return JSON.stringify([{ version: args[args.indexOf('--tag') + 1], commits: [] }]);
      return original(command, args, options);
    };
    syncBuiltinESMExports();
  `);
  git('tag', `${config.tagPrefix}1.9.1`);
  git('commit', '--allow-empty', '-m', 'feat: add automix');
  const sha = git('rev-parse', 'HEAD');
  const result = spawnSync(process.execPath, ['--import', pathToFileURL(join(directory, 'dist/mock-cliff.mjs')).href, 'scripts/release.mjs', 'prepare'], {
    cwd: directory, encoding: 'utf8', env: {
      ...process.env, BUILD_ONLY: 'true', SOURCE_BRANCH: 'main', GITHUB_TOKEN: '', GITHUB_REPOSITORY: 'example/app',
      GITHUB_OUTPUT: join(directory, 'dist/github-output'), GIT_CLIFF_BIN: 'mock-git-cliff',
      BETA_RELEASE: String(isBeta),
    },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.ok(result.stdout.includes(`Automatically selected ${config.tagPrefix}${version}`));
  for (const path of ['desktopApp/package.json', 'desktopApp/src-tauri/tauri.conf.json']) {
    assert.equal(JSON.parse(readFileSync(join(directory, path))).version, version);
  }
  for (const path of ['desktopApp/src-tauri/Cargo.toml', 'desktopApp/src-tauri/Cargo.lock']) {
    assert.ok(readFileSync(join(directory, path), 'utf8').includes(`name = "${config.cargoPackage}"\nversion = "${version}"`));
  }
  assert.match(readFileSync(join(directory, 'desktopApp/src-tauri/Cargo.lock'), 'utf8'), /name = "unrelated-core"\nversion = "0\.1\.0"/);
  assert.equal(run('validate', version).status, 0);
  assert.equal(git('rev-parse', 'HEAD'), sha);
  assert.equal(git('tag'), `${config.tagPrefix}1.9.1`);
  const output = readFileSync(join(directory, 'dist/github-output'), 'utf8');
  assert.ok(output.includes(`version=${version}\ntag=${config.tagPrefix}${version}\nsha=`));
  assert.ok(output.includes(`prerelease=${isBeta}\n`));
  for (const path of [...versionFiles, 'RELEASE.md']) {
    assert.equal(readFileSync(join(directory, 'dist/release-input', path), 'utf8'), readFileSync(join(directory, path), 'utf8'));
  }
  git('add', '.'); git('commit', '-m', `chore(release): ${config.tagPrefix}${version}`); git('tag', `${config.tagPrefix}${version}`);
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  const releasedSha = git('rev-parse', 'HEAD');
  const rerun = (isBeta ? beta : run)('prepare', 'auto');
  assert.equal(rerun.status, 0, rerun.stderr);
  assert.equal(git('rev-parse', 'HEAD'), releasedSha);
  assert.equal(git('status', '--porcelain'), '');
});

test('build-only prepare current uses existing package.json version and appends -beta when BETA_RELEASE is true', t => {
  for (const isBeta of [false, true]) {
    const { directory, git, run, beta } = releaseRepository(t, '1.10.0');
    writeFileSync(join(directory, 'dist/mock-cliff.mjs'), `
      import childProcess from 'node:child_process';
      import { syncBuiltinESMExports } from 'node:module';
      const original = childProcess.execFileSync;
      childProcess.execFileSync = (command, args, options) => {
        if (command === process.env.GIT_CLIFF_BIN) return JSON.stringify([{ version: args[args.indexOf('--tag') + 1], commits: [] }]);
        return original(command, args, options);
      };
      syncBuiltinESMExports();
    `);
    git('tag', `${config.tagPrefix}1.9.1`);
    git('commit', '--allow-empty', '-m', 'feat: already committed feature');
    const sha = git('rev-parse', 'HEAD');
    const expected = isBeta ? '1.10.0-beta' : '1.10.0';
    const result = spawnSync(process.execPath, ['--import', pathToFileURL(join(directory, 'dist/mock-cliff.mjs')).href, 'scripts/release.mjs', 'prepare', 'current'], {
      cwd: directory, encoding: 'utf8', env: {
        ...process.env, BUILD_ONLY: 'true', BETA_RELEASE: String(isBeta), SOURCE_BRANCH: 'main', GITHUB_TOKEN: '', GITHUB_REPOSITORY: 'example/app',
        GITHUB_OUTPUT: join(directory, 'dist/github-output'), GIT_CLIFF_BIN: 'mock-git-cliff',
      },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.stdout.includes(`Preparing ${config.tagPrefix}${expected}`));
    assert.equal(JSON.parse(readFileSync(join(directory, config.packageFile))).version, expected);
    assert.equal((isBeta ? beta : run)('validate', expected).status, 0);
    assert.equal(git('rev-parse', 'HEAD'), sha);
    const output = readFileSync(join(directory, 'dist/github-output'), 'utf8');
    assert.ok(output.includes(`version=${expected}\ntag=${config.tagPrefix}${expected}\nsha=`));
    assert.ok(output.includes(`prerelease=${isBeta}\n`));
    for (const path of [...versionFiles, 'RELEASE.md']) {
      assert.equal(readFileSync(join(directory, 'dist/release-input', path), 'utf8'), readFileSync(join(directory, path), 'utf8'));
    }
  }
});

test('prepare current with BETA_RELEASE pushes detached -beta tag without advancing main, reuses on retry, and rejects duplicate -beta on same version', t => {
  const { directory, git, beta } = releaseRepository(t, '1.10.0');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  writeFileSync(join(directory, 'dist/mock-release-io.mjs'), `
    import childProcess from 'node:child_process';
    import { appendFileSync } from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    const original = childProcess.execFileSync;
    childProcess.execFileSync = (command, args, options) => {
      if (command === process.env.GIT_CLIFF_BIN) return JSON.stringify([{ version: args[args.indexOf('--tag') + 1], commits: [] }]);
      if (command === 'git' && args[0] === 'push') {
        appendFileSync(process.env.PUSH_LOG, JSON.stringify(args) + '\\n');
        return '';
      }
      return original(command, args, options);
    };
    syncBuiltinESMExports();
  `);

  const pushLog = join(directory, 'dist/pushes.jsonl');
  const sourceSha = git('rev-parse', 'HEAD');
  const runPrepare = outputPath => spawnSync(process.execPath, ['--import', pathToFileURL(join(directory, 'dist/mock-release-io.mjs')).href, 'scripts/release.mjs', 'prepare', 'current'], {
    cwd: directory, encoding: 'utf8', env: {
      ...process.env, BUILD_ONLY: 'false', BETA_RELEASE: 'true', SOURCE_BRANCH: 'main', GITHUB_TOKEN: '', GITHUB_REPOSITORY: 'example/app',
      GITHUB_OUTPUT: outputPath, PUSH_LOG: pushLog, GIT_CLIFF_BIN: 'mock-git-cliff',
    },
  });

  const first = runPrepare(join(directory, 'dist/github-output-1'));
  assert.equal(first.status, 0, first.stderr);
  const taggedSha = git('rev-parse', `refs/tags/${config.tagPrefix}1.10.0-beta^{commit}`);
  assert.notEqual(taggedSha, sourceSha);
  assert.equal(git('rev-parse', 'refs/remotes/origin/main'), sourceSha);
  assert.equal(git('rev-parse', 'refs/heads/main'), sourceSha);
  assert.equal(JSON.parse(git('show', `refs/heads/main:${config.packageFile}`)).version, '1.10.0');
  assert.equal(JSON.parse(git('show', `${taggedSha}:${config.packageFile}`)).version, '1.10.0-beta');
  const pushes = readFileSync(pushLog, 'utf8').trim().split(/\r?\n/).map(line => JSON.parse(line));
  assert.deepEqual(pushes, [['push', 'origin', `refs/tags/${config.tagPrefix}1.10.0-beta`]]);

  // Retrying on the same main commit reuses v1.10.0-beta.
  git('checkout', 'main');
  const retry = runPrepare(join(directory, 'dist/github-output-2'));
  assert.equal(retry.status, 0, retry.stderr);
  assert.ok(retry.stdout.includes(`Preparing ${config.tagPrefix}1.10.0-beta`));
  assert.equal(git('rev-parse', 'HEAD'), taggedSha);
  assert.equal(beta('validate', '1.10.0-beta').status, 0);

  // Pushing a non-bumping commit on main keeps package.json at 1.10.0, so a second beta on 1.10.0 is rejected.
  git('checkout', 'main');
  git('commit', '--allow-empty', '-m', 'ci: tweak workflow');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  const second = runPrepare(join(directory, 'dist/github-output-3'));
  assert.notEqual(second.status, 0);
  assert.match(second.stderr, /Beta tag v1\.10\.0-beta already exists/);
});

test('beta notes include only changes since the previous release while stable notes aggregate all intermediate betas', t => {
  const { directory, git } = releaseRepository(t, '1.9.1');
  const stableSha = git('rev-parse', 'HEAD');
  git('tag', `${config.tagPrefix}1.9.1`, stableSha);

  git('commit', '--allow-empty', '-m', 'feat: first beta feature');
  const beta1Source = git('rev-parse', 'HEAD');
  const beta1TagCommit = git('commit-tree', `${beta1Source}^{tree}`, '-p', beta1Source, '-m', `chore(release): ${config.tagPrefix}1.10.0-beta`);
  git('tag', `${config.tagPrefix}1.10.0-beta`, beta1TagCommit);

  git('commit', '--allow-empty', '-m', 'fix: second beta repair');
  const beta2Source = git('rev-parse', 'HEAD');
  const beta2TagCommit = git('commit-tree', `${beta2Source}^{tree}`, '-p', beta2Source, '-m', `chore(release): ${config.tagPrefix}1.10.1-beta`);
  git('tag', `${config.tagPrefix}1.10.1-beta`, beta2TagCommit);

  // Unrelated branch beta tags must never affect main's release notes range.
  git('tag', `${config.tagPrefix}1.99.0-beta`, git('commit-tree', `${beta2Source}^{tree}`, '-m', 'Unrelated branch beta'));

  git('commit', '--allow-empty', '-m', 'ui: final polish before stable');

  writeFileSync(join(directory, 'dist/mock-cliff-range.mjs'), `
    import childProcess from 'node:child_process';
    import { writeFileSync } from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    const original = childProcess.execFileSync;
    childProcess.execFileSync = (command, args, options) => {
      if (command === process.env.GIT_CLIFF_BIN) {
        const range = args.find(arg => arg.includes('..HEAD'));
        if (range && args.includes('--unreleased')) throw new Error('git-cliff range must not be combined with --unreleased');
        const log = range ? original('git', ['log', '--reverse', '--format=%H%x1f%s', range], { encoding: 'utf8' }).trim() : '';
        const commits = log ? log.split(/\\r?\\n/).map(line => {
          const [id, subject] = line.split('\\x1f');
          const m = /^([a-z]+):\\s*(.+)$/.exec(subject);
          const group = m?.[1] === 'feat' ? "What's New?" : m?.[1] === 'fix' ? 'Bug Fixes' : 'Changes';
          return { id, group, message: m?.[2] || subject };
        }) : [];
        writeFileSync(process.env.RANGE_FILE, range || '');
        return JSON.stringify([{ version: args[args.indexOf('--tag') + 1], commits }]);
      }
      return original(command, args, options);
    };
    syncBuiltinESMExports();
  `);

  const preview = (target, rangeFile) => spawnSync(process.execPath, [
    '--import', pathToFileURL(join(directory, 'dist/mock-cliff-range.mjs')).href,
    'scripts/release.mjs', 'preview', target,
  ], {
    cwd: directory, encoding: 'utf8', env: {
      ...process.env, GITHUB_TOKEN: '', GITHUB_REPOSITORY: 'example/app', GIT_CLIFF_BIN: 'mock-git-cliff', RANGE_FILE: rangeFile,
    },
  });

  const b2Range = join(directory, 'dist/range-b2');
  const beta2Preview = preview('1.10.1-beta', b2Range);
  assert.equal(beta2Preview.status, 0, beta2Preview.stderr);
  assert.equal(readFileSync(b2Range, 'utf8'), `${beta1Source}..HEAD`);
  assert.match(beta2Preview.stdout, /second beta repair/);
  assert.doesNotMatch(beta2Preview.stdout, /first beta feature/);
  assert.match(beta2Preview.stdout, /compare\/v1\.10\.0-beta\.\.\.v1\.10\.1-beta/);

  const b3Range = join(directory, 'dist/range-b3');
  const beta3Preview = preview('1.10.2-beta', b3Range);
  assert.equal(beta3Preview.status, 0, beta3Preview.stderr);
  assert.equal(readFileSync(b3Range, 'utf8'), `${beta2Source}..HEAD`);
  assert.match(beta3Preview.stdout, /final polish before stable/);
  assert.doesNotMatch(beta3Preview.stdout, /first beta feature|second beta repair/);
  assert.match(beta3Preview.stdout, /compare\/v1\.10\.1-beta\.\.\.v1\.10\.2-beta/);

  const stableRange = join(directory, 'dist/range-stable');
  const stablePreview = preview('1.10.2', stableRange);
  assert.equal(stablePreview.status, 0, stablePreview.stderr);
  assert.equal(readFileSync(stableRange, 'utf8'), `${stableSha}..HEAD`);
  assert.match(stablePreview.stdout, /first beta feature/);
  assert.match(stablePreview.stdout, /second beta repair/);
  assert.match(stablePreview.stdout, /final polish before stable/);
  assert.match(stablePreview.stdout, /compare\/v1\.9\.1\.\.\.v1\.10\.2/);

  assert.ok(compareReleaseVersions('1.10.0', '1.10.0-beta') > 0);
  assert.ok(compareReleaseVersions('1.10.1-beta', '1.10.0') > 0);
});

test('first release in a forked repo bounds git-cliff notes to desktop history and silences missing-ref noise', t => {
  const directory = mkdtempSync(join(tmpdir(), 'bitchord-fork-test-'));
  t.after(() => {
    assert.ok(resolve(directory).startsWith(`${resolve(tmpdir())}\\bitchord-fork-test-`) || resolve(directory).startsWith(`${resolve(tmpdir())}/bitchord-fork-test-`));
    rmSync(directory, { recursive: true, force: true });
  });
  const git = (...args) => execFileSync('git', args, { cwd: directory, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git('init', '-b', 'main');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.com');
  writeFileSync(join(directory, 'README.md'), 'upstream');
  git('add', 'README.md');
  git('commit', '-m', 'feat: upstream android feature');
  git('tag', 'v1.10');
  git('commit', '--allow-empty', '-m', 'fix: upstream android bugfix');
  const upstreamEndSha = git('rev-parse', 'HEAD');

  mkdirSync(join(directory, 'scripts'));
  mkdirSync(join(directory, 'desktopApp/src-tauri'), { recursive: true });
  mkdirSync(join(directory, 'dist'));
  for (const name of ['release.mjs', 'release-lib.mjs', 'release-config.mjs']) {
    cpSync(new URL(`../scripts/${name}`, import.meta.url), join(directory, 'scripts', name));
  }
  writeFileSync(join(directory, '.gitignore'), 'dist/\nRELEASE.md\n');
  writeFileSync(join(directory, 'desktopApp/package.json'), JSON.stringify({ version: '1.9.1' }));
  writeFileSync(join(directory, 'desktopApp/src-tauri/tauri.conf.json'), JSON.stringify({ version: '1.9.1' }));
  writeFileSync(join(directory, 'desktopApp/src-tauri/Cargo.toml'), `[package]\nname = "${config.cargoPackage}"\nversion = "1.9.1"\n`);
  writeFileSync(join(directory, 'desktopApp/src-tauri/Cargo.lock'), `version = 4\n\n[[package]]\nname = "${config.cargoPackage}"\nversion = "1.9.1"\n`);
  git('add', '.');
  git('commit', '-m', 'Initial Desktop RE commit');
  git('commit', '--allow-empty', '-m', 'fix: desktop playback fix');

  writeFileSync(join(directory, 'dist/mock-cliff-fork.mjs'), `
    import childProcess from 'node:child_process';
    import { writeFileSync } from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    const original = childProcess.execFileSync;
    childProcess.execFileSync = (command, args, options) => {
      if (command === process.env.GIT_CLIFF_BIN) {
        writeFileSync(process.env.ARGS_FILE, JSON.stringify(args));
        const range = args.find(arg => arg.includes('..HEAD'));
        const log = range ? original('git', ['log', '--reverse', '--format=%H%x1f%s', range], { encoding: 'utf8' }).trim() : '';
        const commits = log ? log.split(/\\r?\\n/).map(line => {
          const [id, subject] = line.split('\\x1f');
          const m = /^([a-z]+):\\s*(.+)$/.exec(subject);
          const group = m?.[1] === 'feat' ? "What's New?" : m?.[1] === 'fix' ? 'Bug Fixes' : 'Hidden';
          return { id, group, message: m?.[2] || subject };
        }) : [];
        return JSON.stringify([{ version: args[args.indexOf('--tag') + 1], commits }]);
      }
      return original(command, args, options);
    };
    syncBuiltinESMExports();
  `);

  const argsFile = join(directory, 'dist/cliff-args.json');
  const result = spawnSync(process.execPath, [
    '--import', pathToFileURL(join(directory, 'dist/mock-cliff-fork.mjs')).href,
    'scripts/release.mjs', 'prepare', 'current',
  ], {
    cwd: directory,
    encoding: 'utf8',
    env: {
      ...process.env,
      BUILD_ONLY: 'true',
      BETA_RELEASE: 'false',
      SOURCE_BRANCH: 'main',
      GITHUB_TOKEN: '',
      GITHUB_REPOSITORY: 'example/app',
      GITHUB_OUTPUT: join(directory, 'dist/github-output'),
      GIT_CLIFF_BIN: 'mock-git-cliff',
      ARGS_FILE: argsFile,
    },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stderr, /fatal: Needed a single revision/);
  const cliffArgs = JSON.parse(readFileSync(argsFile, 'utf8'));
  assert.ok(cliffArgs.includes(`${upstreamEndSha}..HEAD`), JSON.stringify(cliffArgs));
  assert.ok(!cliffArgs.includes('--unreleased'), JSON.stringify(cliffArgs));
  const notes = readFileSync(join(directory, 'RELEASE.md'), 'utf8');
  assert.match(notes, /desktop playback fix/);
  assert.doesNotMatch(notes, /upstream android/);
});

test('prepare current retries cleanly on an existing stable tag without committed RELEASE.md', t => {
  const { directory, git } = releaseRepository(t, '1.9.1');
  git('rm', 'RELEASE.md');
  git('commit', '-m', 'chore: untrack release notes');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  git('tag', `${config.tagPrefix}1.9.1`);

  writeFileSync(join(directory, 'dist/mock-retry.mjs'), `
    import childProcess from 'node:child_process';
    import { appendFileSync } from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    const original = childProcess.execFileSync;
    childProcess.execFileSync = (command, args, options) => {
      if (command === process.env.GIT_CLIFF_BIN) return JSON.stringify([{ version: args[args.indexOf('--tag') + 1], commits: [] }]);
      if (command === 'git' && args[0] === 'push') {
        appendFileSync(process.env.PUSH_LOG, JSON.stringify(args) + '\\n');
        return '';
      }
      return original(command, args, options);
    };
    syncBuiltinESMExports();
  `);

  const pushLog = join(directory, 'dist/retry-pushes.jsonl');
  writeFileSync(pushLog, '');
  const result = spawnSync(process.execPath, [
    '--import', pathToFileURL(join(directory, 'dist/mock-retry.mjs')).href,
    'scripts/release.mjs', 'prepare', 'current',
  ], {
    cwd: directory,
    encoding: 'utf8',
    env: {
      ...process.env,
      BUILD_ONLY: 'false',
      BETA_RELEASE: 'false',
      SOURCE_BRANCH: 'main',
      GITHUB_TOKEN: '',
      GITHUB_REPOSITORY: 'example/app',
      GITHUB_OUTPUT: join(directory, 'dist/github-output'),
      PUSH_LOG: pushLog,
      GIT_CLIFF_BIN: 'mock-git-cliff',
    },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(pushLog, 'utf8'), '');
  const generated = readFileSync(join(directory, 'RELEASE.md'), 'utf8');
  assert.ok(generated.startsWith(`<!-- release-prepared: ${config.tagPrefix}1.9.1 -->\n`));
  assert.equal(readFileSync(join(directory, 'dist/release-input/RELEASE.md'), 'utf8'), generated);
});

test('version synchronization changes only the desktop Cargo package', () => {
  const source = `[[package]]\nname = "unrelated-core"\nversion = "0.1.0"\n\n[[package]]\nname = "${config.cargoPackage}"\nversion = "1.9.1"\ndependencies = []\n`;
  assert.equal(replaceCargoVersion(source, config.cargoPackage, '1.10.0'), source.replace('"1.9.1"', '"1.10.0"'));
  assert.throws(() => replaceCargoVersion(source, 'missing', '1.10.0'));
});

test('notes omit empty groups and maintenance, retain breaking changes and deduplicate new humans', () => {
  const notes = renderNotes({ commits: [
    { id: 'abcdef123456', group: "What's New?", message: 'New equalizer', scope: 'audio', breaking: true },
    { id: 'def123456789', group: 'Hidden', message: 'Update documentation' },
    { id: '123456abcdef', group: 'Bug Fixes', message: 'Repair playback', remote: { pr_number: 42 } },
  ], github: { contributors: [
    { username: 'new-user', is_first_time: true, pr_number: 42 },
    { username: 'new-user', is_first_time: true, pr_number: 42 },
    { username: 'existing', is_first_time: false },
    { username: 'dependabot[bot]', is_first_time: true },
    { username: 'Copilot', is_first_time: true },
    { username: 'copilot-swe-agent[bot]', is_first_time: true },
  ] } }, '1.10.0', config.repository, `${config.tagPrefix}1.9.1`);
  const tag = `${config.tagPrefix}1.10.0`;
  const stem = assetStem('1.10.0');
  assert.match(notes, new RegExp(`^<!-- release-prepared: ${tag} -->\\n`));
  assert.doesNotMatch(notes, /^# /m);
  assert.match(notes, /### ✨ What's New/);
  assert.match(notes, /\*\*Breaking:\*\* \*\*audio:\*\*/);
  assert.match(notes, /pull\/42/);
  assert.match(notes, /### 🐛 Bug Fixes/);
  assert.match(notes, /### ❤️ New Contributors/);
  assert.equal(notes.match(/@new-user/g).length, 1);
  assert.doesNotMatch(notes, /### .*Changes|Update documentation|@existing|dependabot|Copilot/i);
  assert.match(notes, /### 📥 Downloads & Installation/);
  for (const asset of [
    `${stem}_windows-x64-setup.exe`,
    `${stem}_windows-x64-portable.zip`,
    `${stem}_macos-arm64.dmg`,
    `${stem}_macos-x64.dmg`,
    `${stem}_linux-x64.AppImage`,
    `${stem}_linux-x64.deb`,
  ]) {
    assert.ok(
      notes.includes(`[\`${asset}\`](https://github.com/${config.repository}/releases/download/${tag}/${asset})`),
      `Missing clickable download link for ${asset}`
    );
  }
  assert.match(notes, /> \[!NOTE\]\n> macOS and Linux support should work in theory/);
  assert.match(notes, /https:\/\/github\.com\/Jed556\/BitChord-Desktop-RE\/issues/);
  assert.match(notes, /compare\/v1\.9\.1\.\.\.v1\.10\.0/);
  const first = renderNotes({}, '1.9.1', config.repository);
  assert.doesNotMatch(first, /### ✨|### 🛠️|### 🐛|### ❤️/);
  assert.doesNotMatch(first, /<!-- release-prepared: v1\.9\.1 -->\n\n---/);
  assert.match(first, /### 📥 Downloads & Installation/);
  assert.match(first, /commits\/v1\.9\.1/);
});

function fixtures() {
  const assets = new Set();
  const manifests = platforms.map(platform => {
    const file = `${platform}.bin`;
    assets.add(file);
    return {
      version: '1.10.0',
      platforms: { [platform]: { signature: 'signed', url: `https://github.com/${config.repository}/releases/download/${config.tagPrefix}1.10.0/${file}` } },
    };
  });
  return { assets, manifests };
}

test('merged updater manifest requires every target, correct versions, unique platforms and existing assets', () => {
  const { assets, manifests } = fixtures();
  const merge = values => mergeManifests(values, '1.10.0', config.repository, assets);
  assert.deepEqual(Object.keys(merge(manifests).platforms), platforms);
  assert.throws(() => merge(manifests.slice(1)), /Missing updater/);
  assert.throws(() => merge([...manifests, manifests[0]]), /Duplicate/);
  assert.throws(() => merge([{ ...manifests[0], version: '1.9.1' }]), /version mismatch/);
  const entry = manifests[0].platforms[platforms[0]];
  entry.url = entry.url.replace('github.com', 'evil.example');
  assert.throws(() => merge(manifests), /Invalid updater/);
  assert.equal(sha256('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

function createSignedPayload(bytes) {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const identifier = Buffer.from('0102030405060708', 'hex');
  const publicBytes = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
  const key = Buffer.from(`untrusted comment: public key\n${Buffer.concat([Buffer.from('Ed'), identifier, publicBytes]).toString('base64')}\n`).toString('base64');
  const signature = sign(null, createHash('blake2b512').update(bytes).digest(), privateKey);
  const packet = Buffer.concat([Buffer.from('ED'), identifier, signature]);
  const trustedComment = 'timestamp:1793118000\tfile:installer.exe';
  const globalSignature = sign(null, Buffer.concat([signature, Buffer.from(trustedComment)]), privateKey);
  const text = `untrusted comment: signature\n${packet.toString('base64')}\ntrusted comment: ${trustedComment}\n${globalSignature.toString('base64')}\n`;
  const encoded = Buffer.from(text).toString('base64');
  return { key, publicBytes, encoded, text };
}

test('updater verification rejects corrupted packages, wrong keys and altered trusted comments', () => {
  const bytes = Buffer.from('signed updater package');
  const { key, publicBytes, encoded, text } = createSignedPayload(bytes);
  verifyUpdaterSignature(bytes, encoded, key);
  assert.throws(() => verifyUpdaterSignature(Buffer.from('tampered'), encoded, key), /does not match/);
  assert.throws(() => verifyUpdaterSignature(bytes, Buffer.from(text.replace('installer.exe', 'different.exe')).toString('base64'), key), /does not match/);
  const wrong = Buffer.from(`untrusted comment: public key\n${Buffer.concat([Buffer.from('Ed'), Buffer.alloc(8), publicBytes]).toString('base64')}\n`).toString('base64');
  assert.throws(() => verifyUpdaterSignature(bytes, encoded, wrong), /Invalid minisign/);
});

test('package-release stage supports unsigned Windows mode and creates a portable ZIP with expected contents', { skip: process.platform !== 'win32' }, t => {
  const directory = mkdtempSync(join(tmpdir(), 'bitchord-stage-test-'));
  t.after(() => {
    assert.ok(resolve(directory).startsWith(resolve(tmpdir())));
    rmSync(directory, { recursive: true, force: true });
  });
  mkdirSync(join(directory, 'scripts'));
  mkdirSync(join(directory, 'target/x86_64-pc-windows-msvc/release/bundle/nsis'), { recursive: true });
  for (const name of ['package-release.mjs', 'release-lib.mjs', 'release-config.mjs']) {
    cpSync(new URL(`../scripts/${name}`, import.meta.url), join(directory, 'scripts', name));
  }
  writeFileSync(join(directory, 'LICENSE'), 'GPL-3.0 test license');
  writeFileSync(join(directory, 'target/x86_64-pc-windows-msvc/release/BitChord Portable.exe'), 'fake-portable-exe');
  writeFileSync(join(directory, 'target/x86_64-pc-windows-msvc/release/bundle/nsis/BitChord_1.9.1_x64-setup.exe'), 'fake-setup');
  writeFileSync(join(directory, 'mock-cargo.mjs'), `
    import childProcess from 'node:child_process';
    import { syncBuiltinESMExports } from 'node:module';
    const original = childProcess.execFileSync;
    childProcess.execFileSync = (command, args, options) => {
      if (command === 'cargo' && args[0] === 'metadata') {
        return JSON.stringify({ target_directory: process.env.TEST_TARGET_DIR });
      }
      return original(command, args, options);
    };
    syncBuiltinESMExports();
  `);
  const result = spawnSync(process.execPath, [
    '--import', pathToFileURL(join(directory, 'mock-cargo.mjs')).href,
    'scripts/package-release.mjs', 'stage', '1.9.1', 'x86_64-pc-windows-msvc',
  ], {
    cwd: directory,
    encoding: 'utf8',
    env: { ...process.env, RELEASE_UNSIGNED: 'true', TEST_TARGET_DIR: join(directory, 'target') },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.ok(existsSync(join(directory, 'dist/release-assets/BitChord_v1.9.1_windows-x64-setup.exe')));
  const zipPath = join(directory, 'dist/release-assets/BitChord_v1.9.1_windows-x64-portable.zip');
  assert.ok(existsSync(zipPath));
  assert.equal(existsSync(join(directory, 'dist/release-assets/manifest-windows-x86_64.json')), false);
  const tarExe = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
  const entries = execFileSync(tarExe, ['-tf', zipPath], { encoding: 'utf8' })
    .split(/\r?\n/).map(line => line.trim().replaceAll('\\', '/').replace(/^\.\//, '')).filter(Boolean);
  assert.ok(!entries.includes('portable.txt'));
  assert.equal(execFileSync(tarExe, ['-xOf', zipPath, './BitChord.exe'], { encoding: 'utf8' }), 'fake-portable-exe');
  for (const expected of ['BitChord.exe', 'LICENSE.txt']) {
    assert.ok(entries.includes(expected), `ZIP missing ${expected}: ${JSON.stringify(entries)}`);
  }
});

test('package-release collect validates assets, verifies signatures, and writes latest.json and checksums.txt', t => {
  const directory = mkdtempSync(join(tmpdir(), 'bitchord-collect-test-'));
  t.after(() => {
    assert.ok(resolve(directory).startsWith(resolve(tmpdir())));
    rmSync(directory, { recursive: true, force: true });
  });
  mkdirSync(join(directory, 'scripts'));
  mkdirSync(join(directory, 'dist/downloaded'), { recursive: true });
  for (const name of ['package-release.mjs', 'release-lib.mjs', 'release-config.mjs']) {
    cpSync(new URL(`../scripts/${name}`, import.meta.url), join(directory, 'scripts', name));
  }
  writeFileSync(join(directory, 'RELEASE.md'), '<!-- release-prepared: v1.10.0 -->\n\nNotes');
  const payload = Buffer.from('signed binary');
  const { key, encoded } = createSignedPayload(payload);
  const version = '1.10.0';
  const tag = `${config.tagPrefix}${version}`;
  const stem = assetStem(version);
  const updaterFiles = {
    'windows-x86_64': `${stem}_windows-x64-setup.exe`,
    'windows-x86_64-portable': `${stem}_windows-x64-portable.zip`,
    'linux-x86_64': `${stem}_linux-x64.AppImage`,
    'darwin-aarch64': `${stem}_macos-arm64.app.tar.gz`,
    'darwin-x86_64': `${stem}_macos-x64.app.tar.gz`,
  };
  for (const [platform, fileName] of Object.entries(updaterFiles)) {
    writeFileSync(join(directory, 'dist/downloaded', fileName), payload);
    writeFileSync(join(directory, 'dist/downloaded', `manifest-${platform}.json`), JSON.stringify({
      version,
      platforms: { [platform]: { signature: encoded, url: `https://github.com/${config.repository}/releases/download/${tag}/${fileName}` } },
    }));
  }
  for (const extra of [
    `${stem}_macos-arm64.dmg`,
    `${stem}_macos-x64.dmg`,
    `${stem}_linux-x64.deb`,
  ]) {
    writeFileSync(join(directory, 'dist/downloaded', extra), 'extra-package');
  }
  const result = spawnSync(process.execPath, ['scripts/package-release.mjs', 'collect', version], {
    cwd: directory,
    encoding: 'utf8',
    env: { ...process.env, BITCHORD_UPDATER_PUBLIC_KEY: key },
  });
  assert.equal(result.status, 0, result.stderr);
  const latest = JSON.parse(readFileSync(join(directory, 'dist/release-assets/latest.json'), 'utf8'));
  assert.equal(latest.version, version);
  assert.deepEqual(Object.keys(latest.platforms).sort(), [...platforms].sort());
  assert.match(latest.notes, /v1\.10\.0/);
  assert.ok(existsSync(join(directory, 'dist/release-assets/checksums.txt')));
});

for (const mode of ['new', 'draft', 'published', 'upload-fails', 'new-prerelease', 'draft-prerelease']) {
  test(`publication handles ${mode} releases without overwriting published notes`, () => {
    const directory = mkdtempSync(join(tmpdir(), 'bitchord-pub-test-'));
    try {
      mkdirSync(join(directory, 'dist/release-assets'), { recursive: true });
      writeFileSync(join(directory, 'RELEASE.md'), 'Prepared release notes');
      writeFileSync(join(directory, 'dist/release-assets/example.zip'), 'package');
      writeFileSync(join(directory, 'mock.mjs'), `
        import { writeFileSync } from 'node:fs';
        const mode = process.env.TEST_RELEASE_MODE;
        const calls = [];
        const release = { id: 1, draft: mode !== 'published', assets: [], body: 'Edited draft notes', upload_url: 'https://uploads.github.com/repos/example/app/releases/1/assets{?name}', html_url: 'https://github.com/example/app/releases/tag/v1.10.0' };
        process.on('exit', () => writeFileSync('calls.json', JSON.stringify(calls)));
        globalThis.fetch = async (input, options = {}) => {
          const url = new URL(input);
          const method = options.method || 'GET';
          const body = typeof options.body === 'string' ? JSON.parse(options.body) : null;
          calls.push({ path: url.pathname, method, body });
          if (url.pathname.includes('/releases/tags/') && ['new', 'upload-fails', 'new-prerelease'].includes(mode)) return new Response('{}', { status: 404 });
          if (url.hostname === 'uploads.github.com') {
            if (mode === 'upload-fails') return new Response('failed', { status: 500 });
            release.assets.push({ name: url.searchParams.get('name'), size: options.body.length });
          }
          return new Response(JSON.stringify(release), { status: 200 });
        };
      `);
      const version = mode.includes('prerelease') ? '1.10.0-beta.1' : '1.10.0';
      const result = spawnSync(process.execPath, ['--import', pathToFileURL(join(directory, 'mock.mjs')).href, resolve('scripts/publish-release.mjs'), version], {
        cwd: directory, encoding: 'utf8', env: { ...process.env, GITHUB_TOKEN: 'test-only', GITHUB_REPOSITORY: 'example/app', RELEASE_SHA: 'a'.repeat(40), TEST_RELEASE_MODE: mode },
      });
      const calls = JSON.parse(readFileSync(join(directory, 'calls.json'), 'utf8'));
      if (mode === 'upload-fails') {
        assert.notEqual(result.status, 0);
        assert.ok(!calls.some(call => call.method === 'PATCH'), 'Failed uploads must leave the release in draft');
        return;
      }
      assert.equal(result.status, 0, result.stderr);
      const reactions = calls.filter(call => call.path.endsWith('/reactions'));
      assert.deepEqual(reactions.map(call => call.body.content), ['heart', 'hooray']);
      if (mode === 'published') assert.ok(calls.every(call => call.method === 'GET' || call.path.endsWith('/reactions')));
      else {
        const publication = calls.find(call => call.method === 'PATCH');
        assert.equal(publication.body.draft, false);
        assert.equal(publication.body.prerelease, mode.includes('prerelease'));
        assert.equal(publication.body.make_latest, mode.includes('prerelease') ? 'false' : 'legacy');
        assert.ok(calls.indexOf(publication) < calls.indexOf(reactions[0]));
        assert.ok(!Object.hasOwn(publication.body, 'body'), 'Publication preserves existing draft edits');
      }
      const creation = calls.find(call => call.method === 'POST' && call.path.endsWith('/releases'));
      if (['new', 'new-prerelease'].includes(mode)) {
        assert.equal(creation.body.name, `${config.tagPrefix}${version}`);
        assert.equal(creation.body.body, 'Prepared release notes');
        assert.equal(creation.body.prerelease, mode.includes('prerelease'));
      }
      else assert.equal(creation, undefined);
    } finally {
      assert.ok(resolve(directory).startsWith(resolve(tmpdir())));
      rmSync(directory, { recursive: true, force: true });
    }
  });
}

test('real git-cliff parsing and build-only preparation synchronize all versions', { skip: !process.env.GIT_CLIFF_BIN }, () => {
  const directory = mkdtempSync(join(tmpdir(), 'bitchord-cliff-test-'));
  const git = (...args) => execFileSync('git', args, { cwd: directory, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  try {
    mkdirSync(join(directory, 'scripts'));
    mkdirSync(join(directory, 'desktopApp/src-tauri'), { recursive: true });
    for (const name of ['release.mjs', 'release-lib.mjs', 'release-config.mjs']) {
      cpSync(new URL(`../scripts/${name}`, import.meta.url), join(directory, 'scripts', name));
    }
    cpSync(new URL('../cliff.toml', import.meta.url), join(directory, 'cliff.toml'));
    writeFileSync(join(directory, '.gitignore'), 'dist/\n');
    writeFileSync(join(directory, 'desktopApp/package.json'), JSON.stringify({ version: '1.9.1' }));
    writeFileSync(join(directory, 'desktopApp/src-tauri/tauri.conf.json'), JSON.stringify({ version: '1.9.1' }));
    writeFileSync(join(directory, 'desktopApp/src-tauri/Cargo.toml'), `[package]\nname = "${config.cargoPackage}"\nversion = "1.9.1"\n`);
    writeFileSync(join(directory, 'desktopApp/src-tauri/Cargo.lock'), `version = 4\n\n[[package]]\nname = "${config.cargoPackage}"\nversion = "1.9.1"\n`);
    git('init', '-b', 'main'); git('config', 'user.name', 'Test'); git('config', 'user.email', 'test@example.com');
    git('add', '.'); git('commit', '-m', 'Desktop port baseline');
    git('tag', 'v1.9.1', git('commit-tree', 'HEAD^{tree}', '-m', 'Upstream Android release'));
    for (const message of ['feat(audio): add equalizer', 'fix!: repair playback', 'perf: reduce overhead', 'ui: adjust layout', 'docs: update readme', 'chore: maintenance']) {
      git('commit', '--allow-empty', '-m', message);
    }
    const originalSha = git('rev-parse', 'HEAD');
    const env = { ...process.env, GITHUB_TOKEN: '', GITHUB_REPOSITORY: config.repository, BUILD_ONLY: 'true' };
    const result = spawnSync(process.execPath, ['scripts/release.mjs', 'prepare', '1.10.0-beta.1'], { cwd: directory, env, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    const notes = readFileSync(join(directory, 'RELEASE.md'), 'utf8');
    for (const value of ['add equalizer', 'repair playback', 'reduce overhead', 'adjust layout', '**Breaking:**']) assert.ok(notes.includes(value), notes);
    assert.doesNotMatch(notes, /update readme|maintenance/);
    assert.doesNotMatch(notes, /\/v1\.9\.1/);
    assert.equal(JSON.parse(readFileSync(join(directory, config.packageFile))).version, '1.10.0-beta.1');
    assert.match(readFileSync(join(directory, 'desktopApp/src-tauri/Cargo.lock'), 'utf8'), /version = "1\.10\.0-beta\.1"/);
    assert.equal(git('rev-parse', 'HEAD'), originalSha);
    assert.equal(git('tag'), 'v1.9.1');
    const validated = spawnSync(process.execPath, ['scripts/release.mjs', 'validate', '1.10.0-beta.1'], { cwd: directory, env, encoding: 'utf8' });
    assert.equal(validated.status, 0, validated.stderr);
  } finally {
    assert.ok(resolve(directory).startsWith(`${resolve(tmpdir())}\\bitchord-cliff-test-`) || resolve(directory).startsWith(`${resolve(tmpdir())}/bitchord-cliff-test-`));
    rmSync(directory, { recursive: true, force: true });
  }
});
