// Read-only wrapper for firebase-admin Firestore / Storage / Auth objects.
// Every object that comes out of a call (refs, snapshots, queries, buckets, files, streams excluded) is wrapped again,
// so snapshot.ref.delete() / doc.collection('x').add() / file.save() are blocked too.
export class ReadOnlyViolation extends Error {
  method: string;
  constructor(method: string) { super(`read-only: "${method}" is blocked`); this.name = 'ReadOnlyViolation'; this.method = method; }
}

export const BLOCKED_METHODS: ReadonlySet<string> = new Set([
  // Firestore
  'set', 'update', 'delete', 'create', 'add', 'batch', 'bulkWriter', 'runTransaction', 'recursiveDelete', 'bundle', 'writeBatch',
  // Storage (Bucket / File)
  'save', 'copy', 'move', 'rename', 'setMetadata', 'createWriteStream', 'createResumableUpload', 'resumableUpload', 'upload',
  'makePublic', 'makePrivate', 'deleteFiles', 'setStorageClass', 'setLabels', 'deleteLabels', 'addLifecycleRule', 'setRetentionPeriod',
  'removeRetentionPeriod', 'setCorsConfiguration', 'lock', 'acl', 'iam', 'createBucket', 'setUserProject', 'enableLogging', 'disableRequesterPays',
  'enableRequesterPays', 'setDefaultEventBasedHold', 'createNotification', 'deleteNotification', 'combine', 'rotateEncryptionKey', 'setEncryptionKey',
  // Auth
  'createUser', 'updateUser', 'deleteUser', 'deleteUsers', 'importUsers', 'setCustomUserClaims', 'revokeRefreshTokens', 'createCustomToken',
  'createSessionCookie', 'generatePasswordResetLink', 'generateEmailVerificationLink', 'generateSignInWithEmailLink', 'generateVerifyAndChangeEmailLink',
  'createProviderConfig', 'updateProviderConfig', 'deleteProviderConfig', 'tenantManager',
]);

/** ALLOW-LIST: the only functions reachable through the wrapper. Anything else (known write, unknown, or added by a later SDK version) throws.
 *  BLOCKED_METHODS above is kept as documentation / for the explicit-name tests; it is not what protects us. */
export const ALLOWED_READ_METHODS: ReadonlySet<string> = new Set([
  // Firestore reads
  'listCollections', 'listDocuments', 'getAll', 'collection', 'doc', 'get', 'data', 'where', 'orderBy', 'limit', 'offset', 'select', 'startAt', 'startAfter', 'endAt', 'endBefore', 'count', 'collectionGroup', 'isEqual',
  // Storage reads
  'getFiles', 'file', 'download', 'exists', 'getMetadata', 'createReadStream',
  // Auth reads
  'listUsers', 'getUser', 'getUserByEmail',
  // value helpers (Timestamp, Date-likes)
  'toMillis', 'toDate', 'toArray', 'toJSON', 'toString', 'valueOf',
]);

/** reads that become writes through an option: file.download({destination}) writes a local file, bucket.get({autoCreate:true}) creates the bucket */
const GUARDED_ARGS: Record<string, (o: any) => string | undefined> = {
  download: (o) => (o && typeof o === 'object' && o.destination !== undefined ? 'destination' : undefined),
  get: (o) => (o && typeof o === 'object' && o.autoCreate ? 'autoCreate' : undefined),
  getFiles: (o) => (o && typeof o === 'object' && o.autoCreate ? 'autoCreate' : undefined),
  exists: (o) => (o && typeof o === 'object' && o.autoCreate ? 'autoCreate' : undefined),
};
const isPlain = (v: object): boolean => {
  const p = Object.getPrototypeOf(v);
  return p === Object.prototype || p === null;
};
const isInert = (v: any): boolean =>
  v instanceof Date || v instanceof Uint8Array || v instanceof ArrayBuffer || (typeof v.pipe === 'function' && typeof v.on === 'function');

export function readOnly<T>(target: T): T {
  return wrap(target) as T;
}

// proxy -> target, so a wrapped ref passed back into the SDK (getAll(ref)) is unwrapped: the SDK stores its arguments and
// would otherwise call its own internals through our allow-list.
const targets = new WeakMap<object, any>();
const unwrapArg = (a: any): any => (a && (typeof a === 'object' || typeof a === 'function') && targets.has(a) ? targets.get(a) : Array.isArray(a) ? a.map(unwrapArg) : a);

function wrap(v: any): any {
  if (v === null || (typeof v !== 'object' && typeof v !== 'function')) return v;
  if (typeof v.then === 'function' && typeof v !== 'function') return v.then(wrap);
  if (Array.isArray(v)) return v.map(wrap);
  if (typeof v === 'object' && isInert(v)) return v;
  if (typeof v === 'object' && isPlain(v) && !Object.values(v).some((x) => typeof x === 'function')) {
    const o: Record<string, unknown> = {};
    for (const k of Object.keys(v)) o[k] = wrap(v[k]);
    return o;
  }
  if (typeof v === 'function') return v; // functions are handled at property access
  const proxy = new Proxy(v, {
    get(t, prop) {
      const val = Reflect.get(t, prop, t);
      if (prop === 'constructor') return Object.freeze({ name: (val as { name?: string } | undefined)?.name ?? '' }); // the real class is never exposed (only its name, for typed.ts)
      if (typeof val === 'function' && typeof prop === 'string' && (BLOCKED_METHODS.has(prop) || !ALLOWED_READ_METHODS.has(prop))) {
        return () => { throw new ReadOnlyViolation(prop); };
      }
      if (typeof val === 'function') {
        return (...args: unknown[]) => {
          const bad = typeof prop === 'string' ? GUARDED_ARGS[prop]?.(args[0]) : undefined;
          if (bad) throw new ReadOnlyViolation(`${String(prop)}(${bad})`);
          const r = val.apply(t, args.map(unwrapArg));
          return wrap(r);
        };
      }
      return wrap(val);
    },
    set() { throw new ReadOnlyViolation('property-set'); },
    deleteProperty() { throw new ReadOnlyViolation('property-delete'); },
  });
  targets.set(proxy, v);
  return proxy;
}
