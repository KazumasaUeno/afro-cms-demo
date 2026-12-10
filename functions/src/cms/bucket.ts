import { getStorage } from 'firebase-admin/storage';
import { assertStorageSafe } from './storageGuard';

/** CMS が使う既定のバケット。エミュレータでは Storage エミュレータが無ければ throw（本物へ出ない） */
export function cmsBucket() {
  assertStorageSafe();
  return getStorage().bucket();
}
