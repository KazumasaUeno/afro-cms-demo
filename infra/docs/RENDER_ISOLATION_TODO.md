# render 関数の隔離（SEC C1・未適用）

render（Chromium）関数は現在**呼び出し元ゼロ**（access-stack.ts のコメント参照）で、VPC の外にある。**呼び出し元を結線する前に**次を入れる。

- 隔離サブネットに置く: NAT 無し・VPC エンドポイント無し・SG の egress 無し（外へ出られない）
- テスト: NAT への経路（0.0.0.0/0 → NAT）が追加されたら失敗する
- フォントは同梱し（`RENDER_FONT_DIR`）、実行時に外部から取得しない
- reserved concurrency を設定（暴走・費用の上限）

出所: security-engineer の U3e レビュー（docs/apps/afro-cms/reviews/2026-12-24-aws-u3e-security-review.md）。
