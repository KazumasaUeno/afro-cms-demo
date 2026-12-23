// Object keys (S3). Every key starts `t/{org}/` so the tenant credential's prefix policy covers it. Segments are validated: no traversal, no slashes.
import { ORG_ID_RE } from '../../platform/keys.ts';

const SEG = /^[A-Za-z0-9_-]{1,100}$/;
const seg = (v: string, what: string): string => { if (!SEG.test(v)) throw new Error(`invalid ${what}`); return v; };
const org = (o: string): string => { if (!ORG_ID_RE.test(o)) throw new Error('invalid org'); return o; };

export const OBJ = {
  /** processed image (the only copy kept) */
  asset: (o: string, p: string, assetId: string): string => `t/${org(o)}/cms/${seg(p, 'p')}/assets/${seg(assetId, 'asset')}/main.webp`,
  assetPrefix: (o: string, p: string, assetId: string): string => `t/${org(o)}/cms/${seg(p, 'p')}/assets/${seg(assetId, 'asset')}/`,
  /** uploaded, unprocessed bytes (bucket lifecycle expires these) */
  staging: (o: string, p: string, uid: string, uploadId: string): string => `t/${org(o)}/cms-uploads/${seg(p, 'p')}/${seg(uid, 'uid')}/${seg(uploadId, 'upload')}`,
  /** DryRun delivery output. `rel` is an already-checked relative CMS key (p/ news/ _cms/) */
  dryrun: (o: string, p: string, jobId: string, rel: string): string => `t/${org(o)}/cms-dryrun/${seg(p, 'p')}/${seg(jobId, 'job')}/${rel}`,
  layout: (o: string, p: string, hash: string): string => `t/${org(o)}/cms/${seg(p, 'p')}/layout/${seg(hash, 'hash')}.html`,
};
