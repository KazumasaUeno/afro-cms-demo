import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/noto-sans-jp/400.css';
import '@fontsource/noto-sans-jp/500.css';
import '@fontsource/noto-sans-jp/700.css';
import '../global.css';
import { ThemeModeProvider } from '@/theme/ThemeMode';
import { ToastProvider } from '@/hooks/useToast';
import { registerLiveRepositories } from '@/repositories';
import { registerAiDraftPort } from '@/features/requirements/aiDraft/aiDraftPort';
import { liveAiDraftPort } from './aiDraftPort';
import { LiveAuthProvider } from './auth';
import { BACKEND_AWS } from '@/aws/config';
import { AwsAuthProvider } from '@/aws/auth/AwsAuthProvider';
import { installBrowserHub } from '@/aws/data/hubBrowser';
import { awsAiDraftPort } from '@/aws/data/stages';
import { useLiveRepositoriesImpl } from './repositories';
import LiveApp from './LiveApp';

/**
 * live モードの入口（index.html の入口を vite.config.ts の afro-live-html が差し替える）。
 * demo の DemoStore・SESSION_KEY・localStorage の状態は読まない（BACKEND_PLAN C3）。
 * 画面の useRepositories() は、ここで登録した Firestore の実装を使う（LiveDataProvider の内側でだけ呼ばれる）
 */
// 認証の切り替え（ビルド時。VITE_BACKEND=aws のときだけ AWS 版。既定は Firebase のまま）。画面ごとの repository の差し替えは U5 part 2
const AuthProvider = BACKEND_AWS ? AwsAuthProvider : LiveAuthProvider;
if (BACKEND_AWS) installBrowserHub(); // 合図（AppSync Events）の受け口。AWS 版のビルドだけ
registerLiveRepositories(useLiveRepositoriesImpl);
// AI 下書きの通信口（DEC lead F2）。画面は VITE_FEATURE_AI_REQUIREMENTS が off なら呼ばない
registerAiDraftPort(BACKEND_AWS ? awsAiDraftPort : liveAiDraftPort);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeModeProvider>
      <ToastProvider>
        <AuthProvider>
          <LiveApp />
        </AuthProvider>
      </ToastProvider>
    </ThemeModeProvider>
  </StrictMode>,
);
