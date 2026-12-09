// stg58Shared の共用ヘルパ（U-0S。docs/design/LIVE_STAGES_5_8_DATA.md）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
export const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
export const exists = (f) => fs.existsSync(path.join(root, f));
