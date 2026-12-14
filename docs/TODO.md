
- [ ] **品質チェックの代理の印（12-14）: お客様本人が完了したとき、承認記録に代理の印の件数が残らない**（CR Minor。proxy は hash に入らない。transition.ts の complete の record）: 監査用に `proxyClientCount` を記録へ足すか判断する（backend-engineer）
- [ ] **代理の印をお客様本人の印に付け直すには一度外す必要がある**（core.ts の applyOps。テストで固定）: 本人が付けたら代理の印を本人の印に置き換える仕様にするか、ユーザーに確認する（product-manager）