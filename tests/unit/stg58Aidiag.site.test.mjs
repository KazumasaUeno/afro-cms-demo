// U-AI: extract.ts / checks.ts は足すだけ（configHash を守る）・ルールの基本チェックは AI なしで単独で使える（NC-D1）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as R from '../../functions/src/ai/diagnosisCatalog.ts';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
// checks.ts は fetch.ts の parameter property のため strip-only で読み込めない → 原文で検査する
const CHECKS = fs.readFileSync(path.join(root, 'functions/src/ai/site/checks.ts'), 'utf8');
import { banNetwork } from './stg58Aidiag/stg58AidiagCommon.mjs';

test.before(() => banNetwork());

const _UNUSED = `<!doctype html><html lang="ja"><head><title>渋谷歯科</title><meta name="description" content="説明"><meta name="robots" content="noindex,follow">
<link rel="canonical" href="https://x.test/"><meta name="viewport" content="width=device-width"><script src="https://cdn.test/a.js"></script><link rel="stylesheet" href="https://cdn.test/a.css"><script src="/own.js"></script></head>
<body><nav><a href="/contact">お問い合わせ</a><a href="/privacy">プライバシーポリシー</a><a href="/company">会社概要</a></nav>
<h1>見出し</h1><form action="/f"></form><a href="tel:0312345678">電話</a><a href="tel:0398765432">電話2</a><img src="http://insecure.test/a.png" alt="a"><p>本文です。</p></body></html>`;

// extract.ts は url.ts の parameter property のため strip-only で読み込めない（既存の制約）→ 原文で検査する。
// 挙動（HTML → 欄）は INT: tests/functions/ai-site.test.mjs（U-AI の統合）で通す。
const EXTRACT = fs.readFileSync(path.join(root, 'functions/src/ai/site/extract.ts'), 'utf8');
const IFACE = EXTRACT.slice(EXTRACT.indexOf('export interface Extracted'), EXTRACT.indexOf('const ENTITIES'));

test('EX-1: Extracted に欄を足す（lang・noindex・form・tel 件数・問い合わせ/プライバシー/会社概要リンク・外部 asset 数・混在コンテンツ）。既存欄は残す', () => {
  for (const k of ['lang', 'noindex', 'hasForm', 'telCount', 'hasContactLink', 'hasPrivacyLink', 'hasCompanyLink', 'externalAssetCount', 'hasMixedContent']) assert.match(IFACE, new RegExp(String.raw`\b${k}\b`), k);
  for (const k of ['title', 'description', 'viewport', 'canonical', 'headings', 'navLinks', 'navItems', 'text', 'images', 'imagesMissingAlt', 'hasStructuredData']) assert.match(IFACE, new RegExp(String.raw`\b${k}\b`), `既存 ${k}`);
});

test('EX-2: tel の番号は持たない（件数だけ。telNumbers 等の欄を作らない）', () => {
  assert.ok(!/tel(Numbers|List|Values)/i.test(IFACE));
});

test('EX-4 (configHash 保護): siteTextOf は不変・基本チェックは既存 10 キーのまま（checks.ts の原文）', () => {
  const fn = CHECKS.slice(CHECKS.indexOf('export function siteTextOf'), CHECKS.indexOf('/** 診断を 1 回行う */'));
  assert.ok(fn.includes("e.title && `title: ${e.title}`"));
  assert.ok(fn.includes("e.navLinks.length > 0 && `nav: ${e.navLinks.join(' | ')}`"));
  for (const k of ['lang', 'noindex', 'hasForm', 'telCount', 'hasContactLink', 'externalAssetCount', 'hasMixedContent']) assert.ok(!fn.includes(k), `siteTextOf が ${k} を読む`);
  const keys = fs.readFileSync(path.join(root, 'functions/src/ai/shared/aiDraft.ts'), 'utf8');
  assert.ok(/https.*viewport.*title-length.*description.*h1-count.*alt-missing.*page-size.*response-time.*sitemap.*structured-data/s.test(keys));
});

test('RB-1: パス単位の robots 判定を足す（既存 robotsDisallowsRoot は残す）', () => {
  assert.match(CHECKS, /export function robotsDisallowsPath\(/);
  assert.match(CHECKS, /export function robotsDisallowsRoot\(/);
  assert.match(CHECKS, /export async function runSiteCheck\(/);
});

test('NC-D1: ルール項目だけで診断できる（AI なし）。21 項目の結果が出て、不合格が分かる', () => {
  const e = { title: '渋谷歯科', description: '説明', viewport: 'width=device-width', canonical: 'https://x.test/', headings: [{ level: 1, text: '見出し' }], navLinks: ['a'], navItems: [], text: '本文です。', images: 1, imagesMissingAlt: 0, hasStructuredData: false, lang: 'ja', noindex: true, hasForm: true, telCount: 2, hasContactLink: true, hasPrivacyLink: true, hasCompanyLink: true, externalAssetCount: 2, hasMixedContent: true };
  const r = R.computeRuleResults({ https: true, httpRedirectsToHttps: true, extracted: e, bytes: 1000, elapsedMs: 2000, sitemap: false, navFetched: 3, navTotal: 4 });
  assert.equal(r.length, 21);
  const by = Object.fromEntries(r.map((x) => [x.id, x]));
  assert.equal(by['R-S5'].ok, false);
  assert.equal(by['R-S7'].ok, false, 'noindex あり');
  assert.equal(by['R-P1'].ok, false);
  assert.equal(by['R-N2'].ok, true, '3/4 = 75% は ≥75% で合格');
});
