import { useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { DESIGN_VARIANTS } from '@/data/designs';
import type { DesignId } from '@/types';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { DesignPreviewView } from './DesignPreviewView';
import { personalize, useDesignContext } from './designContext';
import { currentProject, useDemoOptional } from '@/store/DemoStore';
import { isSiteLive } from '@/data/projectContent';
import type { Device } from './previews/shared';
import { useDemoPins } from './useDemoPins';

const DEVICES: Device[] = ['pc', 'tablet', 'phone'];

/**
 * デザイン案の全画面プレビュー（0.39.4。お客様ポータルの確認・承認から新しいタブで開く）。
 * 管理画面の枠（AppShell）の外に置き、デザイン案・画面・端末を切り替えて見る。
 * URL: /design-preview?project=p3&design=minimal&screen=1&device=pc（不正な値は既定値に戻す）
 * 表示だけで、デザインの選択・承認は記録しない（承認は元の画面で行う）
 * 描画は DesignPreviewView（props だけ。LIVE_DESIGN_IMPL_PLAN U4）。ここは URL とストアから値を作る demo の入れ物
 * mode=site（2026-11-18）: 品質チェックの「制作中のサイトを見る」から開く。採用したデザインだけを出し、案の切り替えは出さない
 */
export default function DesignPreviewPage({ pinsOff = false }: { pinsOff?: boolean } = {}) {
  const [params, setParams] = useSearchParams();
  const projectId = params.get('project') ?? undefined;
  const ctx = useDesignContext(projectId);
  const design: DesignId = (DESIGN_VARIANTS.find((v) => v.id === params.get('design'))?.id ?? 'minimal') as DesignId;
  const screen = Math.min(Math.max(0, Number(params.get('screen')) || 0), ctx.pages.length);
  const device: Device = DEVICES.find((d) => d === params.get('device')) ?? 'pc';
  const variant = personalize(DESIGN_VARIANTS.find((v) => v.id === design)!, ctx);
  const site = params.get('mode') === 'site';
  // 公開後の案件は「公開中のサイト」と呼ぶ（0.46.1。開いたボタンの名前と同じ判定。SitePreviewButton）
  const demo = useDemoOptional();
  const launched = !!demo && isSiteLive((projectId ? demo.state.projects.find((p) => p.id === projectId) : currentProject(demo.state))?.stage ?? 'hearing');
  const siteName = launched ? '公開中のサイト' : '制作中のサイト';
  // チェックする画面の名前（管理者・開発者は「品質チェック」、お客様は「品質確認」）。表示に使うだけなので許す値に絞る
  const checkScreen = params.get('check') === '品質確認' ? '品質確認' : '品質チェック';

  const reducedMotion = useReducedMotion();
  const meta = useMemo(() => {
    const { label, name, tagline, description, palette, fonts } = variant;
    return { label, name, tagline, description, palette, fonts };
  }, [variant]);
  const title = site ? `${siteName} — ${ctx.siteName}` : `${variant.name}（${variant.label}）のプレビュー — ${ctx.siteName}`;

  // ピン（demo は版 1・お客様側。承認前の比べる画面だけ＝mode=site では出さない。選んでいる案件の分だけ＝別の案件の URL では出さない）
  const pinBinding = useDemoPins({ side: 'client', ctx });
  const pinsOn = !pinsOff && !site && !!demo && (!projectId || projectId === demo.state.requirements.projectId);

  const set = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    next.set(key, value);
    setParams(next, { replace: true });
  };

  return (
    <DesignPreviewView
      variant={design}
      ctx={ctx}
      meta={meta}
      reducedMotion={reducedMotion}
      screen={screen}
      device={device}
      siteName={ctx.siteName}
      subject={site ? siteName : `デザイン案（${variant.label}・${variant.name}）`}
      note={site ? (launched ? '公開中のサイトです（デモの見本）。' : `公開前の制作中のサイトです（デモの見本）。チェックは${checkScreen}の画面で行ってください。`) : '見本の表示だけです。承認は元の画面で行ってください。'}
      title={title}
      frameLabel={`${variant.name}のプレビュー`}
      onScreen={(n) => set('screen', String(n))}
      onDevice={(d) => set('device', d)}
      {...(pinsOn ? { pins: pinBinding.binding, pinsSeenKey: pinBinding.seenKey } : {})}
    />
  );
}
