
- [ ] **U-R0 後、下書き・調整中で approvedRevision が社内確認用の版を指すとき、お客様の承認画面は「何も無い」、preview は「見つからない」になる**（以前は「社内で確認中」）。design.ts:196 designVersionDeniedView の対象を requested/approved 以外にも広げるか判断（ui-ux-designer / frontend）
- [ ] **品質チェックの代理の印（12-14）: お客様本人が完了したとき、承認記録に代理の印の件数が残らない**（CR Minor。proxy は hash に入らない。transition.ts の complete の record）: 監査用に `proxyClientCount` を記録へ足すか判断する（backend-engineer）
- [ ] **代理の印をお客様本人の印に付け直すには一度外す必要がある**（core.ts の applyOps。テストで固定）: 本人が付けたら代理の印を本人の印に置き換える仕様にするか、ユーザーに確認する（product-manager）