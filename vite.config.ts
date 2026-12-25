import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import { fileURLToPath, URL } from 'node:url';
import { functionsOrigin } from './src/live/functionsRegion';
import { FRAME_ORIGIN_EMULATOR, FRAME_ORIGIN_PROD } from './src/shared/ai/siteAvatar';

/**
 * データモード（BACKEND_PLAN C1・C2）は **vite の --mode だけ**で決める（.env.local の値では切り替わらない＝demo の回帰 ⑦）。
 * - 既定（`vite` / `vite build`）: demo。Firebase のコードは tree-shake で dist に入らない
 * - `--mode live`: Firebase Hosting 用（設定は .env.live.local の VITE_FIREBASE_*。無ければビルドを失敗させる）
 * - `--mode emulator`: エミュレータ（demo-afro-cms）専用。接続先 127.0.0.1 の分岐はこのモードのビルドにだけ残る
 */
const LIVE_MODES = ['live', 'emulator'];
const EMULATOR_PROJECT_ID = 'demo-afro-cms';
const REQUIRED_FIREBASE_KEYS = ['VITE_FIREBASE_API_KEY', 'VITE_FIREBASE_AUTH_DOMAIN', 'VITE_FIREBASE_PROJECT_ID', 'VITE_FIREBASE_APP_ID'];

/**
 * live / emulator の index.html（C4）。
 * - 入口を src/live/main.tsx に差し替える（demo の src/main.tsx は変えない。demo の App.tsx は読み込んだ時点でルーターを作るので、
 *   同じ入口から分岐すると live でも demo のルーターが動く）
 * - ビルドのときだけ CSP（meta）を入れる。インラインの配色スクリプトは sha256 で許可する（dev サーバーは HMR のため入れない）
 */
/** AWS 版（VITE_BACKEND=aws）の通信先。CSP の connect-src に入れる（無いと API・Cognito・AppSync・S3 の署名 URL がすべて CSP に拒否される＝stg 2026-12-25「通信できませんでした」） */
export interface AwsCsp { apiOrigin: string; region: string; eventsHttpHost: string; eventsRealtimeHost: string }
export function awsConnectSources(a: AwsCsp): string[] {
  const out = [a.apiOrigin, `https://cognito-idp.${a.region}.amazonaws.com`];
  if (a.eventsHttpHost) out.push(`https://${a.eventsHttpHost}`);
  if (a.eventsRealtimeHost) out.push(`wss://${a.eventsRealtimeHost}`);
  out.push(`https://*.s3.${a.region}.amazonaws.com`); // 署名 URL（仮想ホスト形式。バケット名は環境ごと）
  return out.filter(Boolean);
}

function awsCsp(mode: string): AwsCsp | null {
  const e = loadEnv(mode, process.cwd(), 'VITE_');
  if ((process.env.VITE_BACKEND ?? e.VITE_BACKEND) !== 'aws') return null;
  const base = (process.env.VITE_AWS_API_BASE ?? e.VITE_AWS_API_BASE ?? '').trim();
  if (!base) throw new Error('AWS 版のビルドに VITE_AWS_API_BASE がありません');
  return {
    apiOrigin: new URL(base).origin,
    region: (process.env.VITE_AWS_REGION ?? e.VITE_AWS_REGION ?? 'ap-northeast-1').trim(),
    eventsHttpHost: (process.env.VITE_AWS_EVENTS_HTTP_HOST ?? e.VITE_AWS_EVENTS_HTTP_HOST ?? '').trim(),
    eventsRealtimeHost: (process.env.VITE_AWS_EVENTS_REALTIME_HOST ?? e.VITE_AWS_EVENTS_REALTIME_HOST ?? '').trim(),
  };
}

function liveHtml(emulator: boolean, build: boolean, projectId: string, aws: AwsCsp | null = null): Plugin {
  return {
    name: 'afro-live-html',
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        let out = html
          .replace('src="/src/main.tsx"', 'src="/src/live/main.tsx"')
          .replace(/<title>[^<]*<\/title>/, `<title>アフロCMS${emulator ? '（エミュレータ）' : ''}</title>`);
        if (!out.includes('/src/live/main.tsx')) throw new Error('index.html の入口（/src/main.tsx）が見つかりません');
        if (!build) return out;
        const scripts = [...out.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`);
        const connect = aws ? ["'self'", ...awsConnectSources(aws)] : ["'self'", 'https://firestore.googleapis.com', 'https://identitytoolkit.googleapis.com', 'https://securetoken.googleapis.com'];
        // 招待の callable（provisionInvitee。0.46.0）。無いと build 後の画面で招待が CSP に拒否される（code review 2026-11-20 B1）
        if (!emulator && !aws) connect.push(functionsOrigin(projectId));
        if (emulator) connect.push('http://127.0.0.1:8080', 'ws://127.0.0.1:8080', 'http://127.0.0.1:9099', 'http://127.0.0.1:5001');
        const csp = [
          "default-src 'self'",
          `script-src 'self' ${scripts.join(' ')}`,
          // MUI（emotion）が style 要素を差し込むため
          "style-src 'self' 'unsafe-inline'",
          "img-src 'self' data: blob:",
          "font-src 'self' data:",
          `connect-src ${connect.join(' ')}`,
          // AI アバターの枠（IMPL_PLAN_SITE_AVATAR LA-6）。足すのは枠サイトの 1 オリジンだけ。script-src・connect-src は変えない（AC-AV-19）
          `frame-src ${emulator ? FRAME_ORIGIN_EMULATOR : FRAME_ORIGIN_PROD}`,
          "object-src 'none'",
          "base-uri 'self'",
          "form-action 'self'",
        ].join('; ');
        out = out.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />
    <meta http-equiv="Content-Security-Policy" content="${csp}" />`);
        return out;
      },
    },
  };
}

/**
 * live のビルドに、焼き込んだ AI フラグを dist-live/build-meta.json として残す（deploy:firebase が送る前に .env.live.local と突き合わせる）。
 * loadEnv は vite がバンドルへ入れるのと同じ解決（シェルの環境変数・.env・.env.local・.env.live・.env.live.local）。値は parseAiFlagMode と同じ判定
 */
function buildMeta(mode: string): Plugin {
  return {
    name: 'afro-build-meta',
    apply: 'build',
    generateBundle() {
      const raw = loadEnv(mode, process.cwd(), 'VITE_').VITE_FEATURE_AI_REQUIREMENTS;
      const aiFlag = raw === 'internal' || raw === 'on' ? raw : 'off';
      // サイトマップの AI 画面（LIVE_SITEMAP_IMPL_PLAN U-F2。同じ判定）
      const rawSitemap = loadEnv(mode, process.cwd(), 'VITE_').VITE_FEATURE_AI_SITEMAP;
      const aiSitemapFlag = rawSitemap === 'internal' || rawSitemap === 'on' ? rawSitemap : 'off';
      // デザインの AI 文言の画面（LIVE_DESIGN_IMPL_PLAN U-F2。同じ判定）
      const rawDesign = loadEnv(mode, process.cwd(), 'VITE_').VITE_FEATURE_AI_DESIGN;
      const aiDesignFlag = rawDesign === 'internal' || rawDesign === 'on' ? rawDesign : 'off';
      this.emitFile({ type: 'asset', fileName: 'build-meta.json', source: JSON.stringify({ mode, aiFlag, aiSitemapFlag, aiDesignFlag }) });
    },
  };
}

export default defineConfig(({ mode, command }) => {
  const live = LIVE_MODES.includes(mode);
  const emulator = mode === 'emulator';
  let projectId = EMULATOR_PROJECT_ID;
  if (live && command === 'build') {
    const env = loadEnv(mode, process.cwd(), 'VITE_FIREBASE_');
    if (emulator) {
      if (env.VITE_FIREBASE_PROJECT_ID && env.VITE_FIREBASE_PROJECT_ID !== EMULATOR_PROJECT_ID) {
        throw new Error(`emulator のビルドは projectId=${EMULATOR_PROJECT_ID} だけ（${env.VITE_FIREBASE_PROJECT_ID} が指定されています）`);
      }
    } else {
      const missing = REQUIRED_FIREBASE_KEYS.filter((k) => !env[k]?.trim());
      if (missing.length) throw new Error(`live のビルドに必要な設定がありません: ${missing.join(', ')}（.env.live.local。.env.example を参照）`);
      if (env.VITE_FIREBASE_PROJECT_ID.startsWith('demo-')) throw new Error('live のビルドに demo- のプロジェクトは使えません（--mode emulator を使う）');
      projectId = env.VITE_FIREBASE_PROJECT_ID.trim();
    }
  }
  return {
    // GitHub Pages 用のビルドだけサブパスにする（.github/workflows/pages.yml が VITE_BASE を渡す）
    base: process.env.VITE_BASE ?? '/',
    plugins: [react(), ...(live ? [liveHtml(emulator, command === 'build', projectId, awsCsp(mode))] : []), ...(mode === 'live' ? [buildMeta(mode)] : [])],
    resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
    // ビルド時定数（文字列で置き換える）。demo では `'demo' === 'live'` が偽になり、live の import ごと落ちる
    define: {
      'import.meta.env.VITE_DATA_MODE': JSON.stringify(live ? 'live' : 'demo'),
      'import.meta.env.VITE_FIREBASE_EMULATOR': JSON.stringify(emulator ? '1' : '0'),
    },
    // fs.deny は既定を置き換えるので、vite 8.3 の既定（node_modules/vite の @default）を全部並べてから足す。
    // .emulator-login.local（エミュレータのログイン情報。.gitignore 済み）を dev サーバーから配らない（review 2026-11-26 Minor）
    server: { port: 5180, fs: { deny: ['.env', '.env.*', '*.{crt,pem,key,p12,pfx,cer,der}', '.npmrc', '.yarnrc.yml', '**/.git/**', '.emulator-login.local'] } },
    // 共有用（npm run share）: Cloudflare の一時トンネル経由のアクセスだけを許可する
    preview: { port: 4173, allowedHosts: ['.trycloudflare.com'] },
    build: {
      // AWS 版は別の出力先（同じ dist-live を共有すると、前のビルドの chunk が混ざって default の成果物の検査が崩れる）
      outDir: mode === 'live' ? (loadEnv(mode, process.cwd(), 'VITE_BACKEND').VITE_BACKEND === 'aws' || process.env.VITE_BACKEND === 'aws' ? 'dist-live-aws' : 'dist-live') : emulator ? 'dist-emulator' : 'dist',
      chunkSizeWarningLimit: 900,
      rollupOptions: {
        output: {
          manualChunks(id: string) {
            if (!id.includes('node_modules')) return undefined;
            if (id.includes('@xyflow')) return 'flow';
            if (id.includes('@tiptap') || id.includes('prosemirror')) return 'editor';
            if (id.includes('recharts') || id.includes('d3-')) return 'charts';
            if (id.includes('@mui') || id.includes('@emotion')) return 'mui';
            if (id.includes('/firebase/') || id.includes('@firebase')) return 'firebase';
            return undefined;
          },
        },
      },
    },
  };
});
