import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { config } from './release-config.mjs';

// The Rust updater reads BITCHORD_UPDATER_PUBLIC_KEY, while Tauri's bundler validates
// signing against plugins.updater.pubkey. Both must receive the same key.
const pubkey = process.env.BITCHORD_UPDATER_PUBLIC_KEY?.trim();
if (!pubkey) throw new Error('Missing BITCHORD_UPDATER_PUBLIC_KEY');
const updaterConfig = JSON.parse(await readFile(`${config.appPath}src-tauri/tauri.updater.conf.json`, 'utf8'));
updaterConfig.plugins = { updater: { pubkey } };
await mkdir('dist', { recursive: true });
await writeFile('dist/release-config.json', `${JSON.stringify(updaterConfig, null, 2)}\n`);
