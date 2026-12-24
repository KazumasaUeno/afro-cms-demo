// Streams projection (security U2 ruling 1): global feeds are global-PK items written ONLY by a projection Lambda with its own role.
// Pure function: source stream record -> feed write | null. The org comes from the SOURCE PK (server-written), never from item attributes;
// only allow-listed scalar attributes are copied, so a tenant cannot pollute a global feed with values of its choosing.
import { SCHEMA_VERSION } from '../../contracts/index.ts';
import { globalPk, orgOfPk, sk } from './keys.ts';
import type { AttrValue, Item, Key, TableKey } from './ports.ts';

export interface StreamRecord { table: TableKey; eventName: 'INSERT' | 'MODIFY' | 'REMOVE'; newImage?: Item; oldImage?: Item }
export type FeedWrite = { op: 'put'; item: Item } | { op: 'delete'; key: Key };

const ID = /^[A-Za-z0-9_.:@+-]{1,128}$/;
const scalar = (v: AttrValue | undefined): string | number | boolean | undefined => (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? v : undefined);
function copy(src: Item, allow: readonly string[]): Item {
  const out: Item = {};
  for (const k of allow) { const v = scalar(src[k]); if (v !== undefined && !(typeof v === 'string' && v.length > 256)) out[k] = v; }
  return out;
}

/**
 * The PROJ#{p} map item (SK MAP) as read by the projection Lambda (GetItem on its own role). N1: a project/approval feed item is written/deleted
 * ONLY if the map names the SAME org as the source record's PK, so a tenant cannot overwrite or delete another org's feed with a forged T#evil#P#{p}.
 * Missing map / other org => no feed write (fail closed). `reserved` is accepted (the T# item exists, step 3 of project creation may lag).
 */
export interface ProjMap { orgId: string; state: 'reserved' | 'active' }
export function project(rec: StreamRecord, map?: ProjMap | null): FeedWrite | null {
  const img = rec.eventName === 'REMOVE' ? rec.oldImage : rec.newImage;
  if (!img) return null;
  const pk = img.PK, skv = img.SK;
  if (typeof pk !== 'string' || typeof skv !== 'string') return null;
  const org = orgOfPk(pk); // T#{org}#... only; anything else is not a tenant source
  if (!org) return null;
  const rest = pk.slice(`T#${org}#`.length);

  // PROJECT meta: PK T#o#P#{p}, SK META (main) -> PROJ#{p} / FEED
  if (rec.table === 'main' && skv === 'META' && rest.startsWith('P#') && !rest.slice(2).includes('#')) {
    const p = rest.slice(2);
    if (!ID.test(p)) return null;
    if (map?.orgId !== org) return null; // N1
    const key = { PK: globalPk('PROJ', p), SK: 'FEED' };
    if (rec.eventName === 'REMOVE') return { op: 'delete', key };
    const at = scalar(img.updatedAt);
    if (typeof at !== 'string') return null;
    return { op: 'put', item: { ...copy(img, ['name', 'status', 'updatedAt']), ...key, entity: 'FEED_PROJECT', orgId: org, projectId: p, GSI2PK: 'PROJECTS', GSI2SK: sk(at, org, p), schema_version: SCHEMA_VERSION } };
  }
  // APPROVAL (audit table, append-only): PK T#o#P#{p}, SK APPROVAL#... -> PROJ#{p} / APPROVAL#...
  if (rec.table === 'audit' && skv.startsWith('APPROVAL#') && !skv.startsWith('APPROVAL#designRefine#') /* staff-only hand-edit trail, not an approval: never in the admin feed */ && rest.startsWith('P#') && !rest.slice(2).includes('#')) {
    if (rec.eventName !== 'INSERT') return null; // never reflect MODIFY/REMOVE of an append-only record
    const p = rest.slice(2);
    const at = scalar(img.at);
    if (!ID.test(p) || typeof at !== 'string') return null;
    if (map?.orgId !== org) return null; // N1
    return { op: 'put', item: { ...copy(img, ['kind', 'side', 'at']), PK: globalPk('PROJ', p), SK: skv, entity: 'FEED_APPROVAL', orgId: org, projectId: p, GSI2PK: 'APPROVALS', GSI2SK: sk(at, org, p), schema_version: SCHEMA_VERSION } };
  }
  // ORG_MEMBER: PK T#o#MEMBERS, SK MEMBER#{uid} -> USER#{uid} / ORG#{org}   (reverse lookup "my orgs")
  if (rec.table === 'main' && rest === 'MEMBERS' && skv.startsWith('MEMBER#')) {
    const uid = skv.slice('MEMBER#'.length);
    if (!ID.test(uid)) return null;
    const key = { PK: globalPk('USER', uid), SK: sk('ORG', org) };
    if (rec.eventName === 'REMOVE') return { op: 'delete', key };
    return { op: 'put', item: { ...copy(img, ['orgRole', 'status']), ...key, entity: 'FEED_ORG_MEMBER', orgId: org, schema_version: SCHEMA_VERSION } };
  }
  return null;
}
