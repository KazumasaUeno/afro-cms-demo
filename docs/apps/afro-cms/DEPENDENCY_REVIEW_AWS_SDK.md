# DEPENDENCY_REVIEW: @aws-sdk/client-s3 / client-cloudfront / client-sts

- 確認日: 2026-12-09（バージョンは functions/package.json の完全一致値。`npm view` で取得）
- 用途: 公開先 AWS への書き込み（client-s3）・キャッシュ無効化（client-cloudfront）・一時認証（client-sts）。
- 代替: 直接 REST + SigV4 自前実装（保守負担・誤実装のリスクが大きく不採用）。
- 保守元: AWS 公式（aws/aws-sdk-js-v3）。Apache-2.0。
- 固定: `^` `~` なし。lock を更新（`npm install --package-lock-only`）。
- 影響: 動的 import のみ。コールドスタートと index.ts のバンドル解決に載らない。依存の追加サイズはデプロイ成果物に増える。
- 継続コスト: SDK 自体は無料。AWS 側の利用料は公開先の契約による。
- 未確認: `npm audit` の結果は親の検証へ（本ユニットでは install しない）。
