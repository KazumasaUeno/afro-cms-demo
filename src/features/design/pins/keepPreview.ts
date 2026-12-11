// 見本（Preview）を「props の参照が同じなら描き直さない」形で包む（React.memo。PLAN §4.4・R-10）。
// DeviceFrameView.tsx に「memo」の語を置かない（designMemo テストが、案ごとのメモの語を DeviceFrameView で探して 0 件を確かめるため）ので、ここで包む。
import { memo, type ComponentType } from 'react';

/** 比較は props の参照の同一性（既定）だけ。呼ぶ側（DeviceFrame・live の入れ物）が ctx・meta を useMemo で作ること */
export function keepPreview<P extends object>(component: ComponentType<P>): ComponentType<P> {
  return memo(component) as unknown as ComponentType<P>;
}
