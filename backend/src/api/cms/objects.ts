// Object keys (S3). Every key starts `t/{org}/` so the tenant credential's prefix policy covers it. Segments are validated: no traversal, no slashes.
import { ORG_ID_RE } from '../../platform/keys.ts';

const SEG = /^[A-Za-z0-9_-]{1,100}$/;
const seg = (v: string, what: string): string => { if (!SEG.test(v)) throw new Error(`invalid ${what}`); return v; };
const rev = (n: number): number => { if (!Number.isInteger(n) || n < 1 || n > 1000) throw new Error('invalid revision'); return n; };
const hex = (v: string): string => { if (!/^[0-9a-f]{64}$/.test(v)) throw new Error('invalid sha'); return v; };
const org = (o: string): string => { if (!ORG_ID_RE.test(o)) throw new Error('invalid org'); return o; };

/** S3 object tags the infra lifecycle rules filter by (lifecycle cannot wildcard the org segment of cms-uploads). Only TEMPORARY objects carry one; asset / layout objects never do. */
export const CMS_TAG = { upload: 'cms-kind=upload', dryrun: 'cms-kind=dryrun', refineExport: 'cms-kind=refine-export' } as const;
export type CmsTagValue = (typeof CMS_TAG)[keyof typeof CMS_TAG];

export const OBJ = {
  /** processed image (the only copy kept) */
  asset: (o: string, p: string, assetId: string): string => `t/${org(o)}/cms/${seg(p, 'p')}/assets/${seg(assetId, 'asset')}/main.webp`,
  assetPrefix: (o: string, p: string, assetId: string): string => `t/${org(o)}/cms/${seg(p, 'p')}/assets/${seg(assetId, 'asset')}/`,
  /** uploaded, unprocessed bytes (bucket lifecycle expires these) */
  staging: (o: string, p: string, uid: string, uploadId: string): string => `t/${org(o)}/cms-uploads/${seg(p, 'p')}/${seg(uid, 'uid')}/${seg(uploadId, 'upload')}`,
  /** DryRun delivery output. `rel` is an already-checked relative CMS key (p/ news/ _cms/) */
  dryrun: (o: string, p: string, jobId: string, rel: string): string => `t/${org(o)}/cms-dryrun/${seg(p, 'p')}/${seg(jobId, 'job')}/${rel}`,
  /** U3e 1b (studio-present-tables 2.9 / 2.7): design version HTML / images (immutable, content-addressed) and the refine series HTML. NOT under cms/ : partition `p/{pid}/design/`. */
  versionHtml: (o: string, p: string, root: number, sha: string): string => `t/${org(o)}/p/${seg(p, 'p')}/design/versions/r${rev(root)}/html/${hex(sha)}.html`,
  versionImg: (o: string, p: string, root: number, sha: string, ext: 'webp' | 'png' | 'jpg'): string => `t/${org(o)}/p/${seg(p, 'p')}/design/versions/r${rev(root)}/img/${hex(sha)}.${ext}`,
  refineHtml: (o: string, p: string, root: number, sha: string): string => `t/${org(o)}/p/${seg(p, 'p')}/design/refine/r${rev(root)}/html/${hex(sha)}.html`,
  /** temporary refine export file (tagged cms-kind=refine-export; the lifecycle rule expires it) */
  refineExport: (o: string, p: string, uid: string, id: string): string => `t/${org(o)}/p/${seg(p, 'p')}/design/refine-export/${seg(uid, 'uid')}/${seg(id, 'id')}.html`,
  layout: (o: string, p: string, hash: string): string => `t/${org(o)}/cms/${seg(p, 'p')}/layout/${seg(hash, 'hash')}.html`,
};
