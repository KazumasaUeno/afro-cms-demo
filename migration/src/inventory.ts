// F1 inventory (P-02/P-03/P-04). Output = AGGREGATES ONLY: path templates, counts, sizes, type counts, duplicate counts.
// No document IDs, no emails, no hashes of personal data (PLAN §9.2). Internally ids/emails are kept in memory to count and then dropped.
import { classifyFirestore, classifyStorage, collectionTemplateOf, storageTemplateOf, templateOf } from './targets.ts';
import { countTypes, estimateDocBytes, UNSUPPORTED_LABELS, type Typed } from './typed.ts';
import type { AuthUserLike } from './scan.ts';

interface TplStat {
  count: number; phantom: number; bytes: number; maxBytes: number; over100KB: number; over400KB: number; types: Record<string, number>;
}
const newStat = (): TplStat => ({ count: 0, phantom: 0, bytes: 0, maxBytes: 0, over100KB: 0, over400KB: 0, types: {} });

const UID_FIELD = /^(uid|by|owner|author)$|(Uid|Uids|By)$/;
const UID_SHAPE = /^[A-Za-z0-9]{20,36}$/; // Firebase Auth uid shape; filters out 'system' etc.

export class Inventory {
  private fs = new Map<string, TplStat>();
  private st = new Map<string, { count: number; bytes: number }>();
  private accounts = new Set<string>();
  private accountEmails = new Map<string, number>();
  private accountsEmptyEmail = 0;
  private inviteEmails = new Map<string, number>();
  private invitesEmptyEmail = 0;
  private inviteCount = 0;
  private authUids = new Set<string>();
  private authEmails = new Map<string, number>();
  private authEmpty = 0;
  private authDisabled = 0;
  private candidateUids = new Set<string>();
  private approvalKeys = new Map<string, number>();
  private messageSeq = new Map<string, number>();
  private approvalProjects = new Set<string>();
  private messageProjects = new Set<string>();

  addDoc(path: string, data: Typed): void {
    const tpl = templateOf(path);
    const s = this.fs.get(tpl) ?? newStat();
    this.fs.set(tpl, s);
    s.count++;
    const b = estimateDocBytes(path, data);
    s.bytes += b;
    s.maxBytes = Math.max(s.maxBytes, b);
    if (b > 100 * 1024) s.over100KB++;
    if (b > 400 * 1024) s.over400KB++;
    countTypes(data, s.types);
    const seg = path.split('/');
    const id = seg[seg.length - 1];
    const d = (data && typeof data === 'object' && !Array.isArray(data) ? data : {}) as Record<string, Typed>;
    if (tpl === 'accounts/{id}') {
      this.accounts.add(id);
      const e = typeof d.email === 'string' ? d.email.trim().toLowerCase() : '';
      if (!e) this.accountsEmptyEmail++; else this.accountEmails.set(e, (this.accountEmails.get(e) ?? 0) + 1);
      return;
    }
    if (tpl === 'invites/{id}') {
      this.inviteCount++;
      const e = id.trim().toLowerCase();
      if (!e) this.invitesEmptyEmail++; else this.inviteEmails.set(e, (this.inviteEmails.get(e) ?? 0) + 1);
    }
    if (tpl === 'projects/{pid}/approvals/{id}') {
      this.approvalProjects.add(seg[1]);
      const key = `${seg[1]}|${String(d.kind)}|${String(d.rev)}|${String(d.action)}`;
      this.approvalKeys.set(key, (this.approvalKeys.get(key) ?? 0) + 1);
    }
    if (tpl === 'projects/{pid}/messages/{id}') {
      this.messageProjects.add(seg[1]);
      const key = `${seg[1]}|${String(d.seq)}`;
      this.messageSeq.set(key, (this.messageSeq.get(key) ?? 0) + 1);
    }
    if (tpl === 'projects/{pid}/designPinRate/{id}' && UID_SHAPE.test(id)) this.candidateUids.add(id);
    this.collectUids(d);
  }
  private collectUids(v: Typed, field = ''): void {
    if (typeof v === 'string') { if (UID_FIELD.test(field) && UID_SHAPE.test(v)) this.candidateUids.add(v); return; }
    if (Array.isArray(v)) { for (const x of v) this.collectUids(x, field); return; }
    if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) this.collectUids(x, k);
  }
  addPhantom(path: string): void {
    const tpl = templateOf(path);
    const s = this.fs.get(tpl) ?? newStat();
    this.fs.set(tpl, s);
    s.phantom++;
  }
  addFile(name: string, size: number): void {
    const t = storageTemplateOf(name);
    const s = this.st.get(t) ?? { count: 0, bytes: 0 };
    s.count++; s.bytes += size;
    this.st.set(t, s);
    const seg = name.split('/');
    if (seg[0] === 'cms-uploads' && seg.length >= 4 && UID_SHAPE.test(seg[2])) this.candidateUids.add(seg[2]);
  }
  addAuthUser(u: AuthUserLike): void {
    this.authUids.add(u.uid);
    const e = (u.email ?? '').trim().toLowerCase();
    if (!e) this.authEmpty++; else this.authEmails.set(e, (this.authEmails.get(e) ?? 0) + 1);
    if (u.disabled) this.authDisabled++;
  }

  report(meta: { projectId: string; mode: string; at: string; authScanned: boolean; storageScanned: boolean }) {
    const dupGroups = (m: Map<string, number>) => ({ groups: [...m.values()].filter((n) => n > 1).length, extraDocs: [...m.values()].reduce((a, n) => a + (n > 1 ? n - 1 : 0), 0) });
    const crossDup = (a: Map<string, number>, b: Map<string, number>) => [...a.keys()].filter((e) => b.has(e)).length;
    const known = new Set([...this.accounts, ...this.authUids]);
    const unknownUids = [...this.candidateUids].filter((u) => !known.has(u));
    const collections = [...this.fs.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([template, s]) => {
      const t = classifyFirestore(template);
      return {
        template, disposition: t.disposition, note: t.note, docs: s.count, phantomParents: s.phantom, bytesApprox: s.bytes, maxDocBytesApprox: s.maxBytes,
        over100KB: s.over100KB, over400KB: s.over400KB, fieldTypeCounts: s.types,
        unsupportedTypeCounts: Object.fromEntries(UNSUPPORTED_LABELS.filter((l) => s.types[l]).map((l) => [l, s.types[l]])),
      };
    });
    const storage = [...this.st.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([template, s]) => ({ template, disposition: classifyStorage(template).disposition, objects: s.count, bytes: s.bytes }));
    const unmapped = [...collections.filter((c) => c.disposition === 'unmapped').map((c) => c.template), ...storage.filter((s) => s.disposition === 'unmapped').map((s) => s.template)];
    return {
      kind: 'afro-cms-firebase-inventory', version: 1, ...meta,
      readOnly: true,
      totals: { firestoreDocs: collections.reduce((a, c) => a + c.docs, 0), over400KB: collections.reduce((a, c) => a + c.over400KB, 0), storageObjects: storage.reduce((a, s) => a + s.objects, 0), storageBytes: storage.reduce((a, s) => a + s.bytes, 0) },
      collections,
      storage,
      /** P-02: templates present in production but absent from the target table. Must be empty to start migration. */
      unmappedTemplates: unmapped,
      /** P-03 / P-04: counts only */
      users: {
        accounts: this.accounts.size, accountsEmptyEmail: this.accountsEmptyEmail, accountsDuplicateEmail: dupGroups(this.accountEmails),
        invites: this.inviteCount, invitesEmptyEmail: this.invitesEmptyEmail, invitesDuplicateEmail: dupGroups(this.inviteEmails),
        authUsers: meta.authScanned ? this.authUids.size : null, authEmptyEmail: meta.authScanned ? this.authEmpty : null,
        authDuplicateEmail: meta.authScanned ? dupGroups(this.authEmails) : null, authDisabled: meta.authScanned ? this.authDisabled : null,
        accountsNotInAuth: meta.authScanned ? [...this.accounts].filter((u) => !this.authUids.has(u)).length : null,
        authNotInAccounts: meta.authScanned ? [...this.authUids].filter((u) => !this.accounts.has(u)).length : null,
        emailSharedBetweenAccountsAndInvites: crossDup(this.accountEmails, this.inviteEmails),
        /** heuristic (field names ending Uid/Uids/By, uid-shaped values). [INFERENCE]: the transform replaces by exact value set, not by field name */
        distinctUidValuesInBusinessData: this.candidateUids.size,
        uidValuesNotInAccountsOrAuth: unknownUids.length,
      },
      duplicates: {
        approvalsKindRevAction: { projectsWithApprovals: this.approvalProjects.size, ...dupGroups(this.approvalKeys) },
        messagesSeq: { projectsWithMessages: this.messageProjects.size, ...dupGroups(this.messageSeq) },
      },
    };
  }
}

/** Defense in depth: fail if the report contains something that looks like an email or a uid-shaped token. */
export function assertAggregateOnly(report: unknown): void {
  const text = JSON.stringify(report);
  if (/[^\s"@]+@[^\s"@]+\.[a-z]{2,}/i.test(text)) throw new Error('inventory report contains an email-like string');
  const strings = text.match(/"[A-Za-z0-9]{28}"(?!:)/g);
  if (strings) throw new Error('inventory report contains a 28-char id-like string');
}

export { collectionTemplateOf };
