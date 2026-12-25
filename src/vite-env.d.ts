/** ビルド時に vite が文字列へ置き換える環境変数（BACKEND_PLAN C2。既定は demo）。VITE_DATA_MODE・VITE_FIREBASE_EMULATOR は vite.config.ts の define（--mode だけで決まる） */
interface ImportMetaEnv {
  readonly VITE_DATA_MODE?: string;
  readonly VITE_FIREBASE_EMULATOR?: string;
  /** バックエンドの切り替え（'aws' のときだけ AWS 版。それ以外は Firebase。src/aws/config.ts） */
  readonly VITE_BACKEND?: string;
  readonly VITE_AWS_API_BASE?: string;
  readonly VITE_AWS_REGION?: string;
  readonly VITE_AWS_COGNITO_CLIENT_ID?: string;
  readonly VITE_AWS_COGNITO_SIGNUP_CLIENT_ID?: string;
  readonly VITE_AWS_TOTP_ISSUER?: string;
  readonly VITE_AWS_PROJECT_ORG_ID?: string;
  readonly VITE_AWS_EVENTS_HTTP_HOST?: string;
  readonly VITE_AWS_EVENTS_REALTIME_HOST?: string;
  readonly VITE_FIREBASE_API_KEY?: string;
  readonly VITE_FIREBASE_AUTH_DOMAIN?: string;
  readonly VITE_FIREBASE_PROJECT_ID?: string;
  readonly VITE_FIREBASE_APP_ID?: string;
  /** AI 下書きの画面（off | internal | on。既定 off。docs/design/AI_REQUIREMENTS_UI.md §1） */
  readonly VITE_FEATURE_AI_REQUIREMENTS?: string;
  /** サイトマップの AI 下書きの画面（off | internal | on。既定 off。表示だけ・サーバーの AI_SITEMAP_MODE が正。docs/design/LIVE_SITEMAP_AI.md §7） */
  readonly VITE_FEATURE_AI_SITEMAP?: string;
  /** デザインの AI 文言の画面（off | internal | on。既定 off。表示だけ・サーバーの AI_DESIGN_MODE が正。docs/design/LIVE_DESIGN_AI.md §7） */
  readonly VITE_FEATURE_AI_DESIGN?: string;
}
