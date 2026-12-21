// In-memory stand-ins for firebase-admin objects (class names match the real ones so duck typing in typed.ts works).
export class Timestamp {
   seconds: number; nanoseconds: number; constructor(seconds: number, nanoseconds: number) { this.seconds = seconds; this.nanoseconds = nanoseconds;}
  toMillis() { return this.seconds * 1000 + Math.floor(this.nanoseconds / 1e6); }
  static fromMillis(ms: number) { return new Timestamp(Math.floor(ms / 1000), (ms % 1000) * 1e6); }
}
export const counters = { writes: 0 };

const children = (paths: string[], prefix: string, depth: number) => {
  // distinct segment at `depth` below prefix
  const out = new Set<string>();
  for (const p of paths) if (p.startsWith(prefix) && p.split('/').length > depth) out.add(p.split('/').slice(0, depth + (prefix ? prefix.split('/').length - 1 : 0)).join('/'));
  return [...out];
};

export class FakeDb {
  docs: Map<string, any>;
  constructor(docs: Record<string, any>) { this.docs = new Map(Object.entries(docs)); }
  private allPaths() { return [...this.docs.keys()]; }
  private colPaths(parent: string): string[] {
    // collection paths directly under `parent` ('' = root)
    const set = new Set<string>();
    for (const p of this.allPaths()) {
      const seg = p.split('/');
      const pre = parent ? parent.split('/').length : 0;
      if (parent && !p.startsWith(parent + '/')) continue;
      if (seg.length > pre + 1) set.add(seg.slice(0, pre + 1).join('/'));
    }
    return [...set].sort();
  }
  collection(path: string): any {
    const self = this;
    return {
      id: path.split('/').pop(), path,
      async listDocuments() {
        const set = new Set<string>();
        for (const p of self.allPaths()) if (p.startsWith(path + '/')) set.add(p.split('/').slice(0, path.split('/').length + 1).join('/'));
        return [...set].sort().map((x) => self.doc(x));
      },
      add() { counters.writes++; }, doc(id: string) { return self.doc(`${path}/${id}`); },
    };
  }
  doc(path: string): any {
    const self = this;
    return {
      path, id: path.split('/').pop(),
      async listCollections() { return self.colPaths(path).map((c) => self.collection(c)); },
      set() { counters.writes++; }, update() { counters.writes++; }, delete() { counters.writes++; }, create() { counters.writes++; },
      collection(id: string) { return self.collection(`${path}/${id}`); },
    };
  }
  async listCollections() { return this.colPaths('').map((c) => this.collection(c)); }
  async getAll(...refs: any[]) { return refs.map((r) => ({ exists: this.docs.has(r.path), ref: this.doc(r.path), data: () => this.docs.get(r.path) })); }
  batch() { counters.writes++; } bulkWriter() { counters.writes++; } runTransaction() { counters.writes++; } recursiveDelete() { counters.writes++; }
}

export class FakeFile {
   name: string; body: Buffer; metadata: any ; constructor(name: string, body: Buffer, metadata: any = {}) { this.name = name; this.body = body; this.metadata = metadata; this.metadata.size = String(body.length); }
  async download(): Promise<[Buffer]> { return [this.body]; }
  request() { counters.writes++; } restore() { counters.writes++; } save() { counters.writes++; } delete() { counters.writes++; } copy() { counters.writes++; } move() { counters.writes++; } setMetadata() { counters.writes++; } createWriteStream() { counters.writes++; } makePublic() { counters.writes++; }
}
export class FakeBucket {
   files: FakeFile[]; constructor(files: FakeFile[]) { this.files = files;}
  async getFiles() { return [this.files] as [FakeFile[]]; }
  file(n: string) { return this.files.find((f) => f.name === n); }
  request() { counters.writes++; } upload() { counters.writes++; } deleteFiles() { counters.writes++; }
}
export class FakeAuth {
   users: any[]; constructor(users: any[]) { this.users = users;}
  async listUsers(_max?: number, token?: string) { return token ? { users: [] } : { users: this.users, pageToken: undefined }; }
  projectConfigManager() { return { updateProjectConfig() { counters.writes++; } }; } createUser() { counters.writes++; } deleteUser() { counters.writes++; } updateUser() { counters.writes++; } setCustomUserClaims() { counters.writes++; }
}

/** A small, PII-looking but synthetic dataset covering most templates. */
export const UID_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaa'; // 28 chars
export const UID_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbb';
export const UID_C = 'cccccccccccccccccccccccccccc';
export const UID_GHOST = 'gggggggggggggggggggggggggggg';
export function sampleDocs(): Record<string, any> {
  const ts = (ms: number) => Timestamp.fromMillis(ms);
  return {
    [`accounts/${UID_A}`]: { role: 'admin', status: 'active', name: 'Admin Syn', email: 'admin@example.test', createdAt: ts(1700000000123) },
    [`accounts/${UID_B}`]: { role: 'client', status: 'active', name: 'Client Syn', email: 'Client@example.test', projectId: 'p1' },
    [`accounts/${UID_C}`]: { role: 'developer', status: 'active', name: 'Dev Syn', email: 'dev@example.test' },
    'invites/new.person@example.test': { role: 'client', status: 'invited', provisionedUid: null },
    'siteKeys/example.test': { projectId: 'p1' },
    'projects/p1': { name: 'Proj1', memberUids: [UID_C], createdBy: UID_A, updatedAt: ts(1700000001000) },
    'projects/p1/requirements/current': { answers: { a: 1 }, updatedBy: UID_C },
    'projects/p1/approvals/requirements-r1-approve': { kind: 'requirements', rev: 1, action: 'approve', actorUid: UID_B, actorEmail: 'Client@example.test', at: ts(1700000002000), chainSeq: 1, prevHash: null, prevId: null },
    'projects/p1/approvals/build-x': { kind: 'build', rev: 1, action: 'approve', actorUid: UID_A, at: ts(1700000003000), chainSeq: 2 },
    'projects/p1/messages/000001': { seq: 1, authorUid: UID_B, text: 'hello' },
    'projects/p1/messages/000002': { seq: 2, authorUid: UID_C, text: 'hi' },
    'projects/p1/tasks/t1': { title: 'T', createdBy: UID_C },
    'projects/p1/design/internal': { editSeq: 3 },
    'projects/p1/designVersions/r1': { contentHash: 'x' },
    'projects/p1/designVersions/r1/aiHtml/abc': { html: '<p>x</p>' },
    'projects/p1/studioAiPages/a-top/studioAiVariants/minimal-a': { html: '<html>æ</html>', htmlSha256: 'h', gen: 1, variant: 'minimal', slot: 'a', bytes: 17 },
    'projects/p1/studioAiPages/a-top/studioAiParts/brief': { brief: 'b', siteText: 'text' },
    'projects/p1/designMemoEvents/e1-1': { at: ts(1) },
    'presentRuns/r1': { by: UID_A, createdAt: 1700000005000, state: 'ready', expireAt: 4102444800000 },
    'presentRuns/r1/presentVariants/0': { by: UID_A, attempt: 1, html: '<p>v</p>', afterHtml: null, screenshot: { mime: 'image/png', bytes: 6, chunks: 2 } },
    'presentRuns/r1/presentBlobs/0-0': { by: UID_A, data: Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2]) },
    'presentRuns/r1/presentBlobs/0-1': { by: UID_A, data: Buffer.from([3, 4, 5]) },
    'aiUsage/202612': { spentJpy: 10 },
    'strangeCollection/x1': { v: 1 },
  };
}
