// 手直し（HTML-IO）のテスト用 seed（IMPL_PLAN_STUDIO_HTML_IO U0 ⑤。*.test.mjs ではない。design-fixture.mjs の seed() の後に呼ぶ。Admin SDK でエミュレータへ書くだけ）。
// 承認済みの AI 版 r{root}（採用案 selected・全ページ・画像つき）・系列・依頼中の refine・旧方式の承認 を作る。後続の単位（U2〜U6）が使う
import { db, T, freq, sha256hex, studioHtml, STUDIO_PAGE_KEYS } from './design-fixture.mjs';

const { PRESENT_AFTER_CSP } = freq('./lib/ai/shared/presentContract.js');
const { studioDesignContentHashOf, studioDesignVariantMetas } = freq('./lib/ai/shared/studioDesignVersion.js');
const utf8 = (s) => Buffer.byteLength(s, 'utf8');
export const REFINE_SELECTED = 'creative';
export const IMG_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mNgAAIAAAUAAen63NgAAAAASUVORK5CYII=', 'base64');
export const IMG_SHA = sha256hex(IMG_PNG);
export { PRESENT_AFTER_CSP };

/** 承認済みの AI 版のページの HTML（トップだけ画像の枠を持つ）。承認版は neutralize・連絡先の置き換え済みの形 */
export const approvedPageHtml = (pageKey) => studioHtml(pageKey, pageKey === 'a-home' ? `<img data-pimg="${IMG_SHA}" src="data:," alt=""><a href="#">詳細</a>` : '<p>本文</p>');

/**
 * @param o.root 根の版の番号（既定 1）／o.legacy 旧方式（source 無し）の承認にする／o.customerVisible（既定 false＝社内確認用）
 * @param o.refine 依頼中の再承認の版を足す: { revision, changed: pageKey[] }（design.refine を requested にする）
 * @param o.series true で系列の頭・ページ（cur=0）を作る
 * @param o.buildStatus 制作の状態
 */
export async function seedApprovedDesign(o = {}) {
  const root = o.root ?? 1;
  const customerVisible = o.customerVisible ?? false;
  const keys = STUDIO_PAGE_KEYS;
  const pages = keys.map((pageKey) => {
    const html = approvedPageHtml(pageKey);
    return { pageKey, label: pageKey, path: `/${pageKey.slice(2)}`, html: { [REFINE_SELECTED]: { sha: sha256hex(html), bytes: utf8(html) } }, srcGen: { [REFINE_SELECTED]: 1 }, _html: html };
  });
  const verRef = db.doc(`projects/p1/designVersions/r${root}`);
  if (o.legacy) {
    await verRef.set({ schemaVersion: 1, revision: root, templateVersion: 'dsg-tpl@1', contentHash: 'd'.repeat(64) });
  } else {
    const offered = ['minimal', 'creative', 'premium'];
    const mPages = pages.map(({ _html, ...p }) => ({ ...p, html: Object.fromEntries(offered.map((v) => [v, p.html[REFINE_SELECTED]])), srcGen: Object.fromEntries(offered.map((v) => [v, 1])) }));
    const contentHash = await studioDesignContentHashOf({ offered, variants: studioDesignVariantMetas(offered), pages: mPages, customerVisible });
    await verRef.set({
      schemaVersion: 1, source: 'studio-ai', revision: root, offered, variants: studioDesignVariantMetas(offered), pages: mPages, htmlHashes: [...new Set(pages.map((p) => p.html[REFINE_SELECTED].sha))], imgHashes: [IMG_SHA],
      pageCount: pages.length, bytesTotal: 0, basis: { sitemapRevision: 1, sitemapContentHash: 'a'.repeat(64), reqRevision: 2, answersSeq: 0, styleVersion: 1 }, workHash: 'b'.repeat(64), contentHash, submittedAt: T, submittedBy: 'devA', customerVisible,
    });
    for (const p of pages) await verRef.collection('aiHtml').doc(p.html[REFINE_SELECTED].sha).set({ html: p._html, bytes: p.html[REFINE_SELECTED].bytes, htmlSha256: p.html[REFINE_SELECTED].sha });
    await verRef.collection('aiImg').doc(IMG_SHA).set({ schemaVersion: 1, mime: 'image/png', w: 1, h: 1, bytes: IMG_PNG.length, role: 'photo', source: 'site', createdAt: T, data: IMG_PNG });
    await db.doc(`projects/p1/approvals/design-r${root}-approve`).set({ schemaVersion: 1, kind: 'design', action: 'approve', revision: root, variant: REFINE_SELECTED });
    if (o.series) {
      await db.doc(`projects/p1/designRefine/r${root}`).set({ schemaVersion: 1, rootRevision: root, variant: REFINE_SELECTED, pageKeys: keys, createdAt: T });
      for (const p of pages) await db.doc(`projects/p1/designRefine/r${root}/pages/${p.pageKey}`).set({ schemaVersion: 1, pageKey: p.pageKey, rootSha: p.html[REFINE_SELECTED].sha, cur: 0, curSha: p.html[REFINE_SELECTED].sha, updatedAt: T, updatedBy: 'devA' });
    }
  }
  const design = { status: 'approved', revision: root, approvedRevision: root, selected: REFINE_SELECTED, contentHash: 'e'.repeat(64), sitemapRevision: 1 };
  if (o.refine) design.refine = { status: 'requested', revision: o.refine.revision, requestedAt: T, contentHash: 'f'.repeat(64), changedPages: o.refine.changed ?? [keys[0]] };
  await db.doc('projects/p1').update({ design, ...(o.buildStatus ? { build: { status: o.buildStatus } } : {}) });
  return { root, pages: pages.map(({ _html, ...p }) => p), imgSha: IMG_SHA };
}
