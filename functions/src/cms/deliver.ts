/**
 * 配信（DATA §6.1・§6.4。ST-06・ST-13・O17）。公開先は selectPublisher（DryRun が既定。aws は target.mode='aws' かつ env CMS_PUBLISH_MODE='aws'）。
 * その時点の公開版を描くので何度走っても同じ結果に収束する。呼ぶのは publisher SA の関数（deliverCmsPublishTask・cmsTick・runCmsTickNow）だけ
 */
import { renderCmsHtml, validateCmsDoc } from '../shared/cms/doc';
import { checkLayout, renderLayout } from '../shared/cms/layout';
import { assetRelKey, selectPublisher, type PublishTarget, type PublisherDeps } from './publish';
import { collectAssetIds } from './save';
import { stageOk, type CmsProject, type Rec } from './common';

export interface DeliverDeps { storage: { put(k: string, b: Buffer, o?: Rec): Promise<unknown>; delete?(k: string): Promise<unknown> }; loadSdk?: PublisherDeps['loadSdk']; getIdToken: PublisherDeps['getIdToken']; layoutHtml: string;
  /** 公開版が参照する画像（cms/{pid}/assets/{id}/main.webp）の読み出し。画像を参照する公開で未指定なら失敗（黙って画像無しで公開しない） */
  readAsset?: (assetId: string) => Promise<Buffer> }

/** レイアウトが未登録のときの既定（dryrun だけ。aws は開発者が登録した型が要る）。checkLayout を通る形 */
export const DEFAULT_LAYOUT = '<!doctype html><html><head><title>{{title}}</title><meta name="description" content="{{description}}"></head><body>{{content}}<script type="application/ld+json">{{jsonLd}}</script></body></html>';

const keyOf = (page: Rec) => (page.type === 'news' ? `news/${page.slug}/index.html` : `p/${page.slug}/index.html`);

export async function deliverJob(i: { job: Rec; project: CmsProject; page: Rec; published?: Rec | null; target?: PublishTarget & { mode: string }; env: Record<string, string | undefined>; now: Date; deps: DeliverDeps }): Promise<Rec> {
  const { job, project, page, deps } = i;
  const base = { keys: [] as string[], at: i.now.toISOString() };
  // ST-06: 配信の時点で archived・段階・公開先を読み直す
  if (project.archived === true || !stageOk(project) || (i.target as { mode?: string } | undefined)?.mode === 'none') return { ...base, state: 'cancelled', reason: project.archived === true ? 'archived' : !stageOk(project) ? 'stage' : 'mode' };
  if (job.kind !== 'verify' && typeof job.publishSeq === 'number' && job.publishSeq < (page.publishSeq ?? 0)) return { ...base, state: 'superseded', warn: 'cms.publish.superseded' };
  const pid = String(project.id);
  const target = i.target && job.kind === 'verify' ? { ...i.target, mode: 'aws' } : i.target;
  const publisher = selectPublisher({
    pid, jobId: String(job.id), env: i.env,
    target: target as PublishTarget | undefined,
    deps: { storage: { save: (path, body, contentType) => deps.storage.put(path, body, { contentType }) }, loadSdk: deps.loadSdk, getIdToken: deps.getIdToken },
  });
  const state = publisher.mode === 'aws' ? 'delivered' : 'dryrun';
  try {
    if (job.kind === 'verify') { await publisher.remove('_cms/verify.txt', { publishSeq: 0 }); return { ...base, state, verified: publisher.mode === 'aws' }; }
    const key = keyOf(page);
    if (job.kind === 'unpublish') {
      await publisher.remove(key, { publishSeq: job.publishSeq });
      await publisher.invalidate([`/${key.replace(/index\.html$/, '')}`], String(job.id));
      return { ...base, state, keys: [key] };
    }
    const pub = i.published;
    if (!pub || !validateCmsDoc(pub.doc).ok) return { ...base, state: 'failed', lastError: { code: 'invalid-doc' } };
    const lay = checkLayout(deps.layoutHtml);
    if (!lay.ok) return { ...base, state: 'failed', lastError: { code: 'invalid-layout' } };
    const content = renderCmsHtml(pub.doc, { assetUrl: (id) => `/_cms/assets/${id}.webp` });
    const html = renderLayout(deps.layoutHtml, { title: pub.seoTitle || pub.title, description: pub.seoDescription || '', content, jsonLd: { '@context': 'https://schema.org', '@type': 'WebPage', name: pub.title } });
    // 画像は HTML より先に置く（HTML が先に出て画像が 404 の時間を作らない）。assetId は不変なので無効化は要らない
    const assetKeys: string[] = [];
    for (const id of [...new Set([...collectAssetIds(pub.doc), ...(typeof pub.coverAssetId === 'string' ? [pub.coverAssetId] : [])])]) {
      const rel = assetRelKey(id);
      if (!deps.readAsset) throw Object.assign(new Error('asset reader missing'), { code: 'asset-reader-missing' });
      await publisher.put(rel, await deps.readAsset(id), 'image/webp', 'public, max-age=31536000, immutable', { publishSeq: job.publishSeq });
      assetKeys.push(rel);
    }
    await publisher.put(key, Buffer.from(html, 'utf8'), 'text/html; charset=utf-8', 'public, max-age=60', { publishSeq: job.publishSeq });
    await publisher.invalidate([`/${key.replace(/index\.html$/, '')}`], String(job.id));
    return { ...base, state, keys: [key, ...assetKeys] };
  } catch (e) {
    const code = (e as { code?: unknown }).code;
    return { ...base, state: 'retry', lastError: { code: typeof code === 'string' && /^[\w./-]{1,64}$/.test(code) ? code : 'publish-failed' } };
  }
}
