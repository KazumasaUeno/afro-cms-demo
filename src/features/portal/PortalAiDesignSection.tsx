import { Box, ButtonBase, Stack, ToggleButton, ToggleButtonGroup, Typography, CircularProgress } from '@mui/material';
import { Check } from 'lucide-react';
import type { ReactNode } from 'react';
import { AREAS } from '@/components/layout/nav';
import { tokens } from '@/theme/tokens';
import { LiveFrame } from '@/features/present/live/LiveFrame';
import type { AiManifestView, AiVersionPageRead } from '@/features/design/aiVersionRead';
import type { DesignMemoNotes } from '@/features/design/designMemo';
import { PinsSection, type PinsSectionProps } from '@/features/studioAi/pins/PinsSection';
import { studioImageView, type LoadedStudioImage } from '@/features/studioAi/studioImages';
import type { DesignId } from '@/types';
import { REFINE_PORTAL_TEXT } from './refinePortalText';
import { DesignMemosForCustomer, StepCard } from './PortalApprovalParts';
import type { ApprovalStep } from './portalSteps';

/**
 * お客様ポータル 第 4 段「デザイン」の AI 版（IMPL_PLAN_STUDIO_AI_ONLY U9。REQ-SO §6.2）。props だけ（Firestore・callable に触れない）。
 * ページ一覧 → 今のページの 3 案（スマホ / PC の幅）。案はページをまたいで同じ記号（A / B / C）。承認する案を 1 つ選び、全ページをまとめて承認する。
 * HTML は LiveFrame kind="after"（sandbox="" ＋ CSP meta）だけで描く（アプリの DOM には入れない）。読めない・検査を通らない案は「表示できません」（承認も止める）。
 * 費用・生成者・作業中の案・stale の印・印は出さない（目録に入っていない）
 */
export const PORTAL_AI_TEXT = {
  pageHeading: '1. ページを選ぶ',
  compareHeading: (label: string) => `2. 「${label}」のデザイン案を比べて選ぶ`,
  device: { phone: 'スマホの幅', pc: 'パソコンの幅' },
  unreadable: '表示できません',
  unreadablePage: 'このページの案を表示できません。時間をおいて再読み込みしてください。',
  checking: '選んだ案の全ページを確認しています…',
  blocked: '選んだ案の一部のページを表示できないため、承認できません。再読み込みしても直らないときは、アフロへご連絡ください。',
  pickFirst: '案を 1 つ選ぶと承認できます。選んだ案は全ページに適用されます。',
  allPages: (n: number) => `全 ${n} ページをまとめて承認します`,
  loading: '案を読み込んでいます…',
  unsupported: 'この版は表示できません。アフロへご連絡ください。',
  internalReview: '社内で確認中です。確認が済みましたらお知らせします。',
} as const;

const AREA = AREAS.portal;
export const PORTAL_AI_VARIANT_MARK: Record<string, string> = { minimal: 'A', creative: 'B', premium: 'C' };

export type PortalAiAllRead = 'idle' | 'loading' | 'ok' | 'failed';

export interface PortalAiDesignSectionProps {
  step: ApprovalStep; approvedLabel?: string; keepWhenLocked?: boolean; action?: ReactNode; notice?: ReactNode;
  view: AiManifestView; pageKey: string; onPage: (key: string) => void;
  device: 'phone' | 'pc'; onDevice: (d: 'phone' | 'pc') => void;
  read: { loading: true; read: null } | { loading: false; read: AiVersionPageRead };
  selected: DesignId | null; onSelect: (id: DesignId) => void; locked: boolean; allRead: PortalAiAllRead;
  memos?: DesignMemoNotes;
  /** 版の画像（検査済み。U7）。無ければ画像の枠はプレースホルダー */
  images?: ReadonlyMap<string, LoadedStudioImage>;
  /** 再承認（デザインの変更の確認。U11）: 変わったページに印を付ける。案は 1 つで固定（選び直さない）。前の承認版は出さない（D-4） */
  refine?: { changedKeys: readonly string[] };
  /** ピン（U10）。on かつ版が依頼中・承認済みの間だけ呼び出し側が渡す（未指定なら出さない）。お客様には件数（stats）を渡さない */
  pins?: Omit<PinsSectionProps, 'ctx' | 'pageKey' | 'variants' | 'unresolved' | 'showPrevious'>;
}

export function PortalAiDesignSection(p: PortalAiDesignSectionProps) {
  const page = p.view.pages.find((x) => x.pageKey === p.pageKey) ?? p.view.pages[0];
  const variants = p.view.offered.map((id) => ({ id: id as DesignId, ...p.view.variants[id] }));
  const readOf = (id: string) => (p.read.loading ? undefined : p.read.read?.variants[id]);
  return (
    <StepCard step={p.step} action={p.action} {...(p.keepWhenLocked !== undefined ? { keepWhenLocked: p.keepWhenLocked } : {})} {...(p.approvedLabel !== undefined ? { approvedLabel: p.approvedLabel } : {})}>
      {p.notice}
      <Box data-testid="portal-ai-design">
        {p.refine && (
          <Box data-testid="portal-refine-summary" sx={{ mb: 1.5 }}>
            <Typography variant="body2" sx={{ fontWeight: 650 }}>{REFINE_PORTAL_TEXT.heading(p.refine.changedKeys.length)}</Typography>
            <Typography variant="caption" sx={{ display: 'block', color: tokens.color.muted }}>{REFINE_PORTAL_TEXT.contacts}</Typography>
          </Box>
        )}
        <Typography variant="overline" component="p" sx={{ color: AREA.color, mb: 0.5 }}>{PORTAL_AI_TEXT.pageHeading}</Typography>
        <ToggleButtonGroup
          exclusive size="small" value={page?.pageKey ?? null} aria-label="表示するページ" onChange={(_, v: string | null) => v && p.onPage(v)}
          sx={{ flexWrap: 'wrap', gap: 0.5, mb: 2, '& .MuiToggleButton-root': { borderRadius: 2, border: `1px solid ${tokens.color.border}`, textTransform: 'none', minHeight: 44 } }}
        >
          {p.view.pages.map((pg) => (
            <ToggleButton key={pg.pageKey} value={pg.pageKey}>
              {pg.label}
              {p.refine && <Typography component="span" variant="caption" data-testid={`portal-refine-mark-${pg.pageKey}`} sx={{ ml: 0.75, fontWeight: 700, color: p.refine.changedKeys.includes(pg.pageKey) ? AREA.color : tokens.color.muted }}>{p.refine.changedKeys.includes(pg.pageKey) ? REFINE_PORTAL_TEXT.changedMark : REFINE_PORTAL_TEXT.unchangedMark}</Typography>}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} justifyContent="space-between" sx={{ mb: 1 }}>
          <Typography variant="overline" component="p" sx={{ color: AREA.color }}>{PORTAL_AI_TEXT.compareHeading(page?.label ?? '')}</Typography>
          <ToggleButtonGroup exclusive size="small" value={p.device} aria-label="表示する幅" onChange={(_, v: 'phone' | 'pc' | null) => v && p.onDevice(v)} sx={{ '& .MuiToggleButton-root': { minHeight: 44, textTransform: 'none' } }}>
            <ToggleButton value="phone">{PORTAL_AI_TEXT.device.phone}</ToggleButton>
            <ToggleButton value="pc">{PORTAL_AI_TEXT.device.pc}</ToggleButton>
          </ToggleButtonGroup>
        </Stack>
        {p.read.loading ? (
          <Stack alignItems="center" sx={{ py: 4 }}><CircularProgress size={22} aria-label={PORTAL_AI_TEXT.loading} /></Stack>
        ) : (
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: `repeat(${variants.length}, minmax(0, 1fr))` }, gap: 1.5 }} role="radiogroup" aria-label="採用するデザイン">
            {variants.map((v) => {
              const r = readOf(v.id);
              const isSelected = p.selected === v.id;
              const mark = PORTAL_AI_VARIANT_MARK[v.id] ?? '';
              const iv = r?.ok ? studioImageView(r.html, p.images) : null;
              return (
                <Box key={v.id} data-testid={`portal-ai-variant-${v.id}`} sx={{ minWidth: 0, p: 1, borderRadius: 3, border: `2px solid ${isSelected ? AREA.color : tokens.color.border}` }}>
                  {r?.ok ? (
                    <Box sx={{ height: { xs: 360, md: p.device === 'phone' ? 520 : 320 }, border: `1px solid ${tokens.color.border}`, borderRadius: 2, overflow: 'hidden' }}>
                      <LiveFrame html={iv?.html ?? r.html} kind="after" title={`案${mark}（${v.name}）の${page?.label ?? ''}`} {...(p.device === 'phone' ? { fixedWidth: 390 } : {})} />
                    </Box>
                  ) : (
                    <Box sx={{ display: 'grid', placeItems: 'center', height: 140, border: `1px dashed ${tokens.color.border}`, borderRadius: 2, p: 1.5, textAlign: 'center' }}>
                      <Typography variant="caption" role="status">{PORTAL_AI_TEXT.unreadable}</Typography>
                    </Box>
                  )}
                  {iv?.label && <Typography variant="caption" data-testid={`portal-ai-image-label-${v.id}`} sx={{ display: 'block', mt: 0.5 }}>{iv.label}</Typography>}
                  <ButtonBase
                    role="radio" aria-checked={isSelected} disabled={p.locked && !isSelected} onClick={() => { if (!p.locked) p.onSelect(v.id); }}
                    sx={{ display: 'block', width: '100%', textAlign: 'left', mt: 1, p: 1, borderRadius: 2, minHeight: 44, '&.Mui-disabled': { opacity: 0.5 } }}
                  >
                    <Stack direction="row" spacing={1} alignItems="center">
                      {isSelected && <Box sx={{ width: 22, height: 22, borderRadius: '50%', bgcolor: AREA.color, color: tokens.color.onSuccess, display: 'grid', placeItems: 'center', flexShrink: 0 }}><Check size={13} strokeWidth={3} /></Box>}
                      <Box sx={{ minWidth: 0 }}>
                        <Typography variant="overline" sx={{ display: 'block', color: AREA.color }}>案{mark}</Typography>
                        <Typography variant="body2" sx={{ fontWeight: 650 }}>{v.name}</Typography>
                        <Typography variant="caption">{v.tagline}</Typography>
                      </Box>
                    </Stack>
                  </ButtonBase>
                </Box>
              );
            })}
          </Box>
        )}
        {p.selected ? (
          <Typography variant="caption" role="status" data-testid="portal-ai-allread" sx={{ display: 'block', mt: 1.5 }}>
            {p.allRead === 'loading' || p.allRead === 'idle' ? PORTAL_AI_TEXT.checking : p.allRead === 'failed' ? PORTAL_AI_TEXT.blocked : (p.refine ? REFINE_PORTAL_TEXT.allPages : PORTAL_AI_TEXT.allPages)(p.view.pages.length)}
          </Typography>
        ) : (
          <Typography variant="caption" sx={{ display: 'block', mt: 1.5 }}>{PORTAL_AI_TEXT.pickFirst}</Typography>
        )}
        {p.pins && !p.read.loading && p.read.read && (
          <PinsSection
            {...p.pins} ctx={`r${p.view.revision}`} pageKey={page?.pageKey ?? p.pageKey} testId="portal-ai-pins"
            variants={variants.map((v) => {
              const r = readOf(v.id);
              return { id: v.id, name: `案${PORTAL_AI_VARIANT_MARK[v.id] ?? ''}（${v.name}）`, html: r?.ok ? studioImageView(r.html, p.images).html : null, curSha: r?.ok ? r.sha : null };
            })}
          />
        )}
        <DesignMemosForCustomer memos={p.memos} variants={variants.map((v) => ({ id: v.id, label: `案${PORTAL_AI_VARIANT_MARK[v.id] ?? ''}`, name: v.name }))} selected={p.selected} />
      </Box>
    </StepCard>
  );
}
