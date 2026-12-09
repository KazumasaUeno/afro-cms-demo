/**
 * 予約の精算（純関数。AC-I06・I04）。AI を呼ぶ前の失敗（取得失敗・URL・検査）は返金する。AI を呼んだ後の失敗は返金しない（既存の AI 下書きと同じ）。
 * 予約していなければ戻すものも無い
 */
export interface SettleInput { reserved: boolean; aiCalled: boolean; failedAt: 'fetch' | 'precheck' | 'ai' | 'save' | string }

export function settleReservation(i: SettleInput): { refund: boolean } {
  return { refund: i.reserved === true && i.aiCalled !== true };
}
