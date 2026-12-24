# render 関数の隔離（SEC C1-C3・適用済み 2026-12-24 stg）

出所: security-engineer の U3e レビュー（docs/apps/afro-cms/reviews/2026-12-24-aws-u3e-security-review.md）。

| 条件 | 実装 | テスト（infra/test/u3e.test.ts） |
|---|---|---|
| C1 隔離 | access スタックの専用 VPC（10.77.0.0/24・隔離サブネット 2 AZ のみ）。NAT・IGW・VPC エンドポイント・ルート・ピアリング無し。SG は egress/ingress 無し（CDK が入れる「何も通さない」ダミー 1 件 255.255.255.255/32 icmp のみ）。コスト 約 $0 | NAT/IGW/EIP/エンドポイント/TGW/Route が 1 件でも増える・SG の egress が増える・他スタックに VPC/エンドポイントが入る、で失敗 |
| C1 ENI 権限 | AWSLambdaVPCAccessExecutionRole 相当を絞ったインライン（Create＝この VPC のサブネット・SG・ENI、Delete/Assign/Unassign と Describe 2 種は資源 `*`（Lambda が作成時に資源 * で試すため ENI ARN・ec2:Subnet 条件では CreateFunction が失敗・実測 2 回。操作は ENI 系 5 種のみ）） | Describe 2 種だけが `*` を許される例外（u1 のワイルドカード検査） |
| C2 フォント | Noto Sans JP（OFL）Regular/Medium/Bold を release Sans2.004 から取得し sha256 検証（lib/render-font.json）。render-fn/fonts/ と fontconfig/fonts.conf を同梱、LICENSE は fonts/LICENSE.NotoSansJP.txt。env RENDER_FONT_DIR / FONTCONFIG_PATH → 許可ホストは空 | font 固定・スクリプトの検証・fontconfig に外部なし |
| C3 同時実行 | lib/render-config.ts。**stg はアカウント上限 10（未予約 10）で予約不可**（AWS は未予約 10 以上を要求）→ 未設定。呼び出し側（backend の結線）で同時呼び出しを制限すること。上限緩和後に stg=5。prod は上限を確認してから | stg は未設定・設定するなら 5 以下 |

注意: render 関数は VPC 内のため外へ出られない（Chromium は同梱フォントと data: だけ）。呼び出し元の結線は backend 側。Chromium 更新時はフォントの sha256 は変えない（別管理）。

## U3e part 2（studio / present フロー・stg 未デプロイ）
- 同時実行: stg の上限 10・render は予約不可。Map の同時数 studio 3 + present 2 = 5（lib/constructs/worker-flows.ts）。worker は render 呼び出しで失敗したら fail step に落ちる。
- 作業ファイルの掃除: backend は work 置き場（studio/work/・present/{run}/work/）のオブジェクトへ tag `cms-kind=work` を付ける（付くまで掃除は働かない）。lifecycle work-7d。
- env 名 STUDIO_FLOW_ARN / PRESENT_FLOW_ARN は infra 側の仮置き（backend 未結線）。
