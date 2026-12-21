#!/usr/bin/env node
// Emulator layer for the F1 tools: always through `emulators:exec` with an explicit demo- project (never the gcloud default).
// firebase-tools 15 needs JDK 21; this PC has JDK 17, so firebase-tools@14.27.0 (pinned) is used (reference only, see README).
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const project = 'demo-afro-cms-migration';
const FIREBASE_TOOLS_PINNED = 'firebase-tools@14.27.0'; // exact 14.x pin (no env override): the CLI runs with the user's credentials
const cli = FIREBASE_TOOLS_PINNED;
const test = `"node --experimental-strip-types --no-warnings --test tests/emulator.test.ts"`;
const r = spawnSync('npx', ['-y', cli, 'emulators:exec', '--only', 'firestore,auth,storage', '--project', project, '--config', 'emulator/firebase.json', test], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
process.exit(r.status ?? 1);
