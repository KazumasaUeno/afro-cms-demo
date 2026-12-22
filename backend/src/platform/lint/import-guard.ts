// backend/ must not import firebase-admin, firebase-functions, firebase/* (plan 5-3, U2). Dependency-free checker (ESLint is not an approved dep).
// Follows RELATIVE imports transitively, including ones that leave backend/ (e.g. read-only reuse of functions/src/shared/*), so that an
// imported pure function that itself pulls Firebase is caught. Bare packages are not followed (node_modules is not scanned).
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve, relative } from 'node:path';

export const FORBIDDEN = /^(firebase|firebase-admin|firebase-functions|@firebase\/[^/]+|@google-cloud\/firestore)(\/.*)?$/;
const EXTS = ['', '.ts', '.mts', '.js', '.mjs', '.cjs', '/index.ts', '/index.js'];
const SRC_EXT = /\.(ts|mts|js|mjs|cjs)$/;

export function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
}

export function specifiers(src: string): string[] {
  const code = stripComments(src);
  const out: string[] = [];
  const re = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*|\bimport\s+)(['"`])([^'"`\n]+)\1/g;
  for (let m = re.exec(code); m; m = re.exec(code)) out.push(m[2] as string);
  return out;
}

export interface Violation { file: string; specifier: string; chain: string[] }

function resolveRel(from: string, spec: string): string | null {
  const base = resolve(dirname(from), spec);
  for (const e of EXTS) { const p = base + e; if (existsSync(p) && statSync(p).isFile()) return p; }
  return null;
}

export function listSources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) out.push(...listSources(p));
    else if (SRC_EXT.test(name)) out.push(p);
  }
  return out;
}

/** Scan every source under `roots` (default: backend contracts+src) and everything they import relatively. */
export function scan(roots: string[], fixtureAware = false): Violation[] {
  const seen = new Set<string>();
  const violations: Violation[] = [];
  const visit = (file: string, chain: string[]): void => {
    if (seen.has(file)) return;
    seen.add(file);
    const src = readFileSync(file, 'utf8');
    for (const spec of specifiers(src)) {
      if (FORBIDDEN.test(spec)) { violations.push({ file, specifier: spec, chain: [...chain, file] }); continue; }
      if (spec.startsWith('.')) {
        const r = resolveRel(file, spec);
        if (r && SRC_EXT.test(r)) visit(r, [...chain, file]);
      }
    }
  };
  for (const root of roots) {
    if (!existsSync(root)) continue;
    const files = statSync(root).isDirectory() ? listSources(root) : [root];
    for (const f of files) {
      if (!fixtureAware && /[\\/]test[\\/]fixtures[\\/]/.test(f)) continue; // fixtures deliberately contain violations
      visit(f, []);
    }
  }
  return violations;
}

export function format(v: Violation, base: string): string {
  return `${relative(base, v.file)}: forbidden import "${v.specifier}"${v.chain.length > 1 ? ` (reached via ${v.chain.map((c) => relative(base, c)).join(' -> ')})` : ''}`;
}
