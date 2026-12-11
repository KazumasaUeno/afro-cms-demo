/**
 * demo のピンメモ（PLAN_DESIGN_PINS §4.5）の純粋な更新関数。reducer と、画面の binding（結果を先に知る）が同じ関数を使う。
 * 版は常に 1（DEMO_PIN_REVISION）・件数は案件あたり DEMO_PIN_LIMIT。保存は design.pins / design.pinRevs（STATE_VERSION は上げない）。
 * 検査は共有契約（@/shared/ai/designPins）と同じ値を使う。時刻は呼び出し側が渡す（純粋のまま）。
 */
import type { DesignState } from '@/types';
import {
  DEMO_PIN_LIMIT, DEMO_PIN_REVISION, DESIGN_PIN_DEVICES, DESIGN_PIN_ID_RE, DESIGN_PIN_PAGE_KEY_RE, DESIGN_PIN_VARIANTS,
  checkPinText, pinKeyOf, pinPositionOk,
  type DesignPinDevice, type DesignPinDoc, type DesignPinRevDoc, type DesignPinSide, type DesignPinVariant,
} from '@/shared/ai/designPins';

export type DemoPinAction =
  | { type: 'pinCreate'; requestId: string; side: DesignPinSide; variant: DesignPinVariant; pageKey: string; screen: number; pageLabel: string; device: DesignPinDevice; x: number; y: number; text: string; at: string }
  | { type: 'pinEdit'; pinId: string; baseEditSeq: number; text: string; side: DesignPinSide; at: string }
  | { type: 'pinResolve'; pinId: string; resolved: boolean; side: DesignPinSide; at: string }
  | { type: 'pinDelete'; pinId: string; side: DesignPinSide };

export type DemoPinResult = { ok: true } | { ok: false; reason: string };

export const DEMO_REV_KEY = `r${DEMO_PIN_REVISION}`;

const TEXT_REASON: Record<string, string> = {
  empty: 'メモを入力してください',
  'too-long': 'メモが長すぎます',
  'too-many-lines': 'メモの行数が多すぎます',
  'bad-chars': '使えない文字が含まれています',
  type: 'メモを入力してください',
};

const emptyRev = (at: string): DesignPinRevDoc => ({
  schemaVersion: 1, revision: DEMO_PIN_REVISION, nextPinNo: 1, activeCount: 0, byKey: {}, deletedCount: 0, deletedBy: { afro: 0, client: 0 }, createdTotal: 0, updatedAt: at,
});

/** requestId（UUID）から決まるピン ID（20 桁の英数字。同じ requestId なら同じ ID＝冪等） */
export const demoPinId = (requestId: string): string => requestId.replace(/[^0-9a-f]/gi, '').slice(0, 20).padEnd(20, '0');

type Done = { design: DesignState; result: DemoPinResult };
const fail = (design: DesignState, reason: string): Done => ({ design, result: { ok: false, reason } });

/** 1 つの操作を適用する。失敗なら design はそのまま（同じ参照）で result に理由を返す */
export function applyDemoPin(design: DesignState, a: DemoPinAction): Done {
  const pins = design.pins ?? {};
  const rev = design.pinRevs?.[DEMO_REV_KEY];
  const write = (nextPins: Record<string, DesignPinDoc>, nextRev: DesignPinRevDoc): Done => ({
    design: { ...design, pins: nextPins, pinRevs: { ...(design.pinRevs ?? {}), [DEMO_REV_KEY]: nextRev } },
    result: { ok: true },
  });

  switch (a.type) {
    case 'pinCreate': {
      const id = demoPinId(a.requestId);
      if (pins[id]) return { design, result: { ok: true } }; // 同じ requestId の再送
      const chk = checkPinText(a.text);
      if (!chk.ok) return fail(design, TEXT_REASON[chk.code] ?? 'other');
      if (!(DESIGN_PIN_DEVICES as readonly string[]).includes(a.device) || !pinPositionOk(a.device, a.x, a.y)) return fail(design, 'other');
      if (!(DESIGN_PIN_VARIANTS as readonly string[]).includes(a.variant) || !DESIGN_PIN_PAGE_KEY_RE.test(a.pageKey)) return fail(design, 'other');
      const key = pinKeyOf(a.variant, a.device, a.screen);
      if (!key) return fail(design, 'other');
      const cur = rev ?? emptyRev(a.at);
      if (cur.activeCount >= DEMO_PIN_LIMIT) return fail(design, 'pin-limit');
      const doc: DesignPinDoc = {
        schemaVersion: 1, revision: DEMO_PIN_REVISION, variant: a.variant, pageKey: a.pageKey, screen: a.screen, pageLabel: a.pageLabel.slice(0, 60),
        device: a.device, x: a.x, y: a.y, pinNo: cur.nextPinNo, text: chk.text, resolved: false, side: a.side,
        createdAt: a.at, updatedAt: a.at, editSeq: 1, textSide: a.side, textAt: a.at,
      };
      return write({ ...pins, [id]: doc }, {
        ...cur, nextPinNo: cur.nextPinNo + 1, activeCount: cur.activeCount + 1, createdTotal: cur.createdTotal + 1,
        byKey: { ...cur.byKey, [key]: (cur.byKey[key] ?? 0) + 1 }, updatedAt: a.at,
      });
    }
    case 'pinEdit': {
      const p = DESIGN_PIN_ID_RE.test(a.pinId) ? pins[a.pinId] : undefined;
      if (!p || !rev) return fail(design, 'not-found');
      const chk = checkPinText(a.text);
      if (!chk.ok) return fail(design, TEXT_REASON[chk.code] ?? 'other');
      if (a.baseEditSeq !== p.editSeq) return fail(design, 'conflict');
      if (chk.text === p.text) return { design, result: { ok: true } };
      return write({ ...pins, [a.pinId]: { ...p, text: chk.text, editSeq: p.editSeq + 1, updatedAt: a.at, textSide: a.side, textAt: a.at } }, { ...rev, updatedAt: a.at });
    }
    case 'pinResolve': {
      const p = DESIGN_PIN_ID_RE.test(a.pinId) ? pins[a.pinId] : undefined;
      if (!p || !rev) return fail(design, 'not-found');
      if (p.resolved === a.resolved) return { design, result: { ok: true } };
      const { resolvedSide: _s, resolvedAt: _t, ...rest } = p;
      const next: DesignPinDoc = a.resolved ? { ...rest, resolved: true, resolvedSide: a.side, resolvedAt: a.at, updatedAt: a.at } : { ...rest, resolved: false, updatedAt: a.at };
      return write({ ...pins, [a.pinId]: next }, { ...rev, updatedAt: a.at });
    }
    case 'pinDelete': {
      const p = DESIGN_PIN_ID_RE.test(a.pinId) ? pins[a.pinId] : undefined;
      if (!p || !rev) return fail(design, 'not-found');
      const { [a.pinId]: _gone, ...rest } = pins;
      const key = pinKeyOf(p.variant, p.device, p.screen);
      const byKey = { ...rev.byKey };
      if (key) { const n = (byKey[key] ?? 1) - 1; if (n > 0) byKey[key] = n; else delete byKey[key]; }
      return write(rest, {
        ...rev, activeCount: Math.max(0, rev.activeCount - 1), byKey, deletedCount: rev.deletedCount + 1,
        deletedBy: { ...rev.deletedBy, [a.side]: rev.deletedBy[a.side] + 1 },
      });
    }
  }
}
