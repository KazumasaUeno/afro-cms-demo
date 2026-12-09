// stg58Cms の共用フィクスチャ（U-B テスト先行。契約は各 test の冒頭コメント）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
export const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
export const exists = (f) => fs.existsSync(path.join(root, f));
export const NOW = new Date('2026-12-10T03:00:00.000Z');
export const caller = (role, o = {}) => ({ uid: `${role}-1`, role, name: `${role} name`, email: `${role}@example.invalid`, assigned: role === 'developer', ...o });
export const project = (o = {}) => ({ id: 'p1', stage: 'operation', archived: false, operation: { reviewCount: 0 }, ...o });
export const doc = (text = 'hello') => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
export const draft = (o = {}) => ({ title: 'About', doc: doc(), seoTitle: 'About', seoDescription: 'desc', coverAssetId: null, ...o });
export const page = (o = {}) => ({ pageId: 'pg1', type: 'page', slug: 'about', status: 'draft', editSeq: 3, reviewSeq: 0, publishSeq: 0, eventSeq: 0, hasPublished: false, isTop: false, ...o });
// 例外の code を取る（HttpsError 相当: {code}）
export function codeOf(fn) {
  try { fn(); } catch (e) { return e.code ?? e.message; }
  return null;
}
export const ACTIONS = ['requestReview', 'withdrawReview', 'approvePublish', 'reject', 'publish', 'schedule', 'cancelSchedule', 'unpublish', 'restore', 'delete'];
