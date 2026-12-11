/**
 * ピンメモの画面の契約（docs/design/PLAN_DESIGN_PINS.md §4.4。U1 で凍結。以後の変更は lead-architect の承認）。
 * 型だけ。import は react の型・@/types・純粋な共有契約（@/shared/ai/designPins）だけ。
 * pins/ のどのファイルも @/store・useDemo*・designVariants・@/data/designs を import しない（純粋性テスト）。
 * demo の値は入れ物（DesignStudioPage 等）が Binding にして props で渡す。live は購読＋callable が同じ型を作る。
 */
import type { ReactNode } from 'react';
import type { DesignId } from '@/types';
import type { DesignPinDevice, DesignPinDoc, DesignPinSide } from '@/shared/ai/designPins';

/** 画面に出すピン（文書＋ID。型ガード pinDocOf を通ったものだけ） */
export interface DesignPin extends DesignPinDoc {
  id: string;
}

/** 置けない理由（UX §2。画面は文言を pinText.ts から引く） */
export type DesignPinReadOnlyReason = 'archived' | 'adjusting' | 'not-assigned' | 'draft' | 'version-changed' | 'unavailable';

/** 版ごとの集計（お客様も読める designPinRevs/r{N}） */
export interface DesignPinRevStats {
  deletedCount: number;
  deletedBy: { afro: number; client: number };
}

/** onCreate に渡す値（revision・side・requestId はサーバー／binding が決める） */
export interface DesignPinDraft {
  variant: DesignId;
  pageKey: string;
  device: DesignPinDevice;
  x: number;
  y: number;
  text: string;
}

/** 操作の結果。失敗は画面文言のキー（pinText.ts）だけを返す */
export type DesignPinResult = { ok: true } | { ok: false; reason: string };

export interface DesignPinBinding {
  /** 今の版のピン（クライアントで pinNo 昇順に並べる前提） */
  pins: DesignPin[];
  /** 前の版のピン（読むだけ。開いたときだけ取得＝lazy）。未取得は null */
  previous: DesignPin[] | null;
  revStats: DesignPinRevStats | null;
  revision: number;
  status: 'requested' | 'approved' | 'draft';
  /** 置ける・編集・解決・削除できるか（サーバーと同じ条件。UD-9） */
  canWrite: boolean;
  /** 自分の側（作る・新着の判定に使う） */
  side: DesignPinSide;
  readOnlyReason?: DesignPinReadOnlyReason;
  loading: boolean;
  error: string | null;
  onCreate: (draft: DesignPinDraft) => Promise<DesignPinResult>;
  onEdit: (pinId: string, baseEditSeq: number, text: string) => Promise<DesignPinResult>;
  onResolve: (pinId: string, resolved: boolean) => Promise<DesignPinResult>;
  onDelete: (pinId: string) => Promise<DesignPinResult>;
  onLoadPrevious: () => void;
}

/**
 * 見本の拡大縮小する箱の中へ描く層（DeviceFrameView の Box の中。Preview の兄弟）。
 * box は縮小の箱の要素（座標変換の基準）。scale は画面の倍率 s（印は scale(1/s)）。
 * overlay を渡すのは スタジオの大きいプレビュー・拡大 Dialog・/design-preview の 3 か所だけ。thumbnail では描かない。
 */
export type DeviceFrameOverlay = (frame: { scale: number; width: number; height: number; box: HTMLElement }) => ReactNode;
