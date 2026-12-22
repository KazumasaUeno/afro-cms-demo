import { Box, Button, ButtonBase, IconButton, Stack, TextField, Tooltip, Typography } from '@mui/material';
import { workOf } from '@/store/projectWork';
import { CLIENT_PROJECT_ID } from '@/components/layout/nav';
import { useForceLightMode } from '@/theme/ThemeMode';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowRight, Bot, Check, ChevronLeft, ChevronRight, ClipboardList, FilePlus, Maximize2, Minimize2, Newspaper, Play, RotateCcw, Search, Send, ShieldCheck, Sparkles, User, UserCheck, X, Zap } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useDemoOptional } from '@/store/DemoStore';
import { createSeedState } from '@/store/seed';
import { STAGES } from '@/data/projects';
import { PROPOSAL_LIBRARY } from '@/data/requirements';
import { DESIGN_VARIANTS, offeredVariants } from '@/data/designs';
import { AiBadge, AiMark, ProgressRing, StatusPill } from '@/components/ui';
import { LogoMark } from '@/components/layout/Logo';
import { BrandLogoPlate } from '@/components/layout/BrandLogoPlate';
import { ResetDemoDialog } from '@/components/layout/ResetDemoDialog';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { tokens } from '@/theme/tokens';
import { LANDSCAPE_PHONE } from '@/theme/media';
import type { DemoState, DesignId } from '@/types';
import { seedSitemap, sitemapCreated } from '@/data/sitemap';
import { copyFor, designContextFromState, personalize, type DesignContext } from '@/features/design/designContext';
import { ChipSelect } from '@/features/requirements/AnswerInput';
import { initialSlideIndex } from './slideLink';

const c = tokens.color;

/**
 * 背の低い画面（ツールバー付きのノート PC。1920x855・1366x768・1280x720 など）で、スライドが下で切れないように詰める。
 * スライドの本体（main）は画面の高さ − 約 136px。背が低いときだけ文字・余白を段階的に小さくし、大きい画面の見た目は変えない（2026-12-10 リハーサル F6）。
 * 横幅 900px 未満（スマホ・縦向きタブレット）は従来どおり縦にスクロールする。
 */
const SHORT = '@media (max-height: 1000px) and (min-width: 900px)';
const SHORTER = '@media (max-height: 900px) and (min-width: 900px)';
const TINY = '@media (max-height: 800px) and (min-width: 900px)';

export function SlideFrame({ eyebrow, title, lead, children }: { eyebrow: string; title: ReactNode; lead?: ReactNode; children?: ReactNode }) {
  return (
    <Box sx={{ maxWidth: 1120, mx: 'auto', width: '100%' }}>
      <Typography variant="overline" sx={{ color: c.primary, fontSize: 12 }}>{eyebrow}</Typography>
      <Typography component="h2" sx={{ fontSize: { xs: 26, md: 40 }, fontWeight: 700, letterSpacing: '-0.03em', lineHeight: 1.2, mt: 0.5, [SHORT]: { fontSize: 32 }, [SHORTER]: { fontSize: 26 }, [TINY]: { fontSize: 24 } }}>{title}</Typography>
      {lead && <Typography sx={{ fontSize: { xs: 15, md: 18 }, color: c.muted, mt: 1.5, maxWidth: 760, lineHeight: 1.7, [SHORT]: { fontSize: 16, mt: 1 }, [SHORTER]: { fontSize: 14, lineHeight: 1.5 } }}>{lead}</Typography>}
      {children && <Box sx={{ mt: { xs: 3, md: 5 }, [SHORT]: { mt: 3 }, [SHORTER]: { mt: 2 }, [TINY]: { mt: 1.5 } }}>{children}</Box>}
    </Box>
  );
}

/** 見出しの強調（タイトルと同じ AI のグラデーション文字） */
const gradText = { background: tokens.aiGradient, WebkitBackgroundClip: 'text', color: 'transparent' } as const;

/* 1. タイトル（2026-12-02 ユーザーの修正指示 CMSプレゼンページ.pptx 1枚目） */
function TitleSlide() {
  return (
    <Box sx={{ maxWidth: 1000, mx: 'auto', textAlign: 'center' }}>
      <Box sx={{ display: 'inline-flex', mb: 3 }}><LogoMark size={64} /></Box>
      <Typography variant="overline" sx={{ display: 'block', color: c.primary, fontSize: 13 }}>アフロ AI CMS — AI Web Production Platform</Typography>
      <Typography component="h1" sx={{ fontSize: { xs: 30, md: 56 }, fontWeight: 750, letterSpacing: '-0.04em', lineHeight: 1.15, mt: 2 }}>
        <Box component="span" sx={gradText}>AI×プロ品質。</Box><br />WEBサイト制作から運用まで<br />ワンストップ対応の<br />新次元CMS。
      </Typography>
      <Typography sx={{ fontSize: { xs: 15, md: 19 }, color: c.muted, mt: 3, lineHeight: 1.8 }}>
        営業・要件定義・制作・品質管理・運用・改善まで。<br />AIのスピードと人の手によるプロ技術をぎゅっと融合。
      </Typography>
    </Box>
  );
}

/* 2. スピードとコスト（pptx 2枚目で追加。タイトルと同じ形・補足文はなし） */
function SpeedSlide() {
  return (
    <Box sx={{ maxWidth: 1000, mx: 'auto', textAlign: 'center' }}>
      <Box sx={{ display: 'inline-flex', mb: 3 }}><LogoMark size={64} /></Box>
      <Typography variant="overline" sx={{ display: 'block', color: c.primary, fontSize: 13 }}>アフロ AI CMS — AI Web Production Platform</Typography>
      <Typography component="h2" sx={{ fontSize: { xs: 30, md: 56 }, fontWeight: 750, letterSpacing: '-0.04em', lineHeight: 1.2, mt: 2 }}>
        圧倒的<Box component="span" sx={gradText}>スピードとコスト</Box>の秘密を<br />ご体験ください
      </Typography>
    </Box>
  );
}

/** スライドの見本の「AI 分析」（事前に用意した結果を少し待ってから出す。外部へは送らない） */
function useMockRun(reduced: boolean, ms: number) {
  const [run, setRun] = useState(0);
  const [done, setDone] = useState(reduced);
  useEffect(() => {
    if (reduced) {
      setDone(true);
      return;
    }
    setDone(false);
    const t = window.setTimeout(() => setDone(true), ms);
    return () => window.clearTimeout(t);
  }, [reduced, run, ms]);
  return { done, run, replay: () => setRun((r) => r + 1) };
}

/** 入力ウィンドの見本（ヒアリング画面の入力欄と同じ部品。その場で書き換えられる） */
function InputWindow({ title, children, action }: { title: string; children: ReactNode; action: ReactNode }) {
  return (
    <Box sx={{ p: 3, borderRadius: 4, bgcolor: '#fff', border: `1px solid ${c.border}`, boxShadow: tokens.shadow.sm, display: 'flex', flexDirection: 'column', gap: 2 }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center">
        <Typography sx={{ fontWeight: 700 }}>{title}</Typography>
        <StatusPill tone="neutral" dot={false}>入力</StatusPill>
      </Stack>
      {children}
      <Box>{action}</Box>
    </Box>
  );
}

function FieldLabel({ children }: { children: ReactNode }) {
  return <Typography component="div" sx={{ fontWeight: 700, fontSize: 13, mb: 0.75 }}>{children}</Typography>;
}

/** 分析中の帯（AI のグラデーションが伸びる） */
function RunningBar({ run, ms, label }: { run: number; ms: number; label: string }) {
  return (
    <Box sx={{ p: 2 }}>
      <Typography variant="body2" color="text.secondary">{label}</Typography>
      <Box sx={{ height: 4, borderRadius: 2, bgcolor: c.bgSubtle, mt: 1, overflow: 'hidden' }}>
        <motion.div key={run} initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ duration: ms / 1000, ease: 'easeInOut' }} style={{ height: '100%', background: tokens.aiGradient, transformOrigin: 'left' }} />
      </Box>
    </Box>
  );
}

function RunButton({ done, reduced, onClick, idle, busy }: { done: boolean; reduced: boolean; onClick: () => void; idle: string; busy: string }) {
  return <Button variant="contained" startIcon={done ? <Play size={14} /> : <Sparkles size={14} />} onClick={onClick} disabled={reduced || !done}>{done ? idle : busy}</Button>;
}

/* 3. AI要件定義: ヒアリング（現状の課題・あるべき姿）の入力ウィンド → AI の解決策（pptx 3枚目） */
function AnalysisSlide({ reduced }: { reduced: boolean }) {
  const ms = 1400;
  const { done, run, replay } = useMockRun(reduced, ms);
  const [issue, setIssue] = useState('スマホで見づらく、問い合わせが月20件ほどから伸びない。法人ギフトの入口が分かりにくい。');
  const [goal, setGoal] = useState('ひと目で魅力が伝わり、スマホからでも迷わず相談・注文できるサイト。');
  return (
    <SlideFrame eyebrow="① ヒアリング → ② 要件定義" title="現状の課題とあるべき姿に対しAIが解決策を分析" lead="ヒアリングの内容をカテゴリごとに 1 画面で入力（CSV で一括も可）。現行サイトと競合を分析し、改善提案書のたたき台を数分で作ります。">
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1.2fr' }, gap: 3 }}>
        <InputWindow title="ヒアリング・要件定義の入力" action={<RunButton done={done} reduced={reduced} onClick={replay} idle="もう一度分析" busy="分析しています…" />}>
          <Box>
            <FieldLabel>現状の課題</FieldLabel>
            <TextField size="small" fullWidth multiline minRows={2} value={issue} onChange={(e) => setIssue(e.target.value)} inputProps={{ 'aria-label': '現状の課題' }} />
          </Box>
          <Box>
            <FieldLabel>あるべき姿</FieldLabel>
            <TextField size="small" fullWidth multiline minRows={2} value={goal} onChange={(e) => setGoal(e.target.value)} inputProps={{ 'aria-label': 'あるべき姿' }} />
          </Box>
        </InputWindow>
        <Box>
          <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1.5 }}>
            <Typography sx={{ fontWeight: 700 }}>AIの解決策</Typography>
            <AiBadge />
          </Stack>
          <Stack spacing={1.5} aria-live="polite">
            {(done ? PROPOSAL_LIBRARY.slice(0, 4) : []).map((pp, i) => (
              <motion.div key={`${run}-${pp.id}`} initial={reduced ? false : { opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.1, duration: 0.35, ease: tokens.motion.ease }}>
                <Box sx={{ p: 2, borderRadius: 3, bgcolor: '#fff', border: `1px solid ${c.border}`, display: 'flex', gap: 1.5 }}>
                  <StatusPill tone={pp.priority === 'high' ? 'danger' : 'warning'}>{pp.priority === 'high' ? '優先度 高' : '優先度 中'}</StatusPill>
                  <Box sx={{ minWidth: 0 }}>
                    <Typography variant="body2" sx={{ fontWeight: 700 }}>{pp.title}</Typography>
                    <Typography variant="caption" sx={{ color: c.success, fontWeight: 600 }}>{pp.impact}</Typography>
                  </Box>
                </Box>
              </motion.div>
            ))}
            {!done && <RunningBar run={run} ms={ms} label="課題とあるべき姿の差から、解決策を分析しています…" />}
          </Stack>
        </Box>
      </Box>
    </SlideFrame>
  );
}

/* 4. デザインヒアリング: デザインに関する入力ウィンド → 貴社ブランドのデザインを整理（pptx 4枚目で追加） */
const MOODS = ['上品', '親しみやすい', '力強い', 'ナチュラル', '先進的'];
function BrandSlide({ reduced }: { reduced: boolean }) {
  const ms = 1400;
  const { done, run, replay } = useMockRun(reduced, ms);
  const { state } = usePresentState();
  const ctx = useMemo(() => designContextFromState(state), [state]);
  const [moods, setMoods] = useState<string[]>(['上品', 'ナチュラル']);
  const [ref, setRef] = useState('落ち着いた色で、写真が大きいカフェのサイト');
  // 色はデザイン案（DESIGN_VARIANTS）と同じ見本の配色を使う（値を二重に持たない）
  const swatches = personalize(offeredVariants()[0], ctx).palette;
  const rows: { k: string; v: ReactNode }[] = [
    { k: 'カラー', v: <Stack direction="row" spacing={0.75}>{swatches.map((hex) => <Box key={hex} sx={{ width: 28, height: 28, borderRadius: '8px', bgcolor: hex, border: `1px solid ${c.border}` }} />)}</Stack> },
    { k: '書体', v: <Typography variant="body2" sx={{ fontWeight: 600 }}>見出しは明朝体で上品に、本文は読みやすいゴシック体</Typography> },
    { k: 'トーン', v: <Stack direction="row" sx={{ flexWrap: 'wrap', gap: 0.75 }}>{(moods.length ? moods : ['上品']).map((m) => <StatusPill key={m} tone="primary" dot={false}>{m}</StatusPill>)}</Stack> },
    { k: '写真', v: <Typography variant="body2" sx={{ fontWeight: 600 }}>商品と店内の写真を大きく、余白を広めに</Typography> },
  ];
  return (
    <SlideFrame eyebrow="④ 制作 — デザインヒアリング ｜ サンプル（ライブ提案とは連動しません）" title="貴社ブランドのデザインを整理" lead="好みの雰囲気や参考サイトを入力するだけ。AIが色・書体・トーンを整理し、デザイン案の土台にします。">
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1.2fr' }, gap: 3 }}>
        <InputWindow title="デザインに関するヒアリング" action={<RunButton done={done} reduced={reduced} onClick={replay} idle="もう一度整理" busy="整理しています…" />}>
          <Box>
            <FieldLabel>好みの雰囲気（複数可）</FieldLabel>
            <ChipSelect label="好みの雰囲気" options={MOODS} value={moods} multiple onChange={setMoods} />
          </Box>
          <Box>
            <FieldLabel>参考にしたいサイト・イメージ</FieldLabel>
            <TextField size="small" fullWidth multiline minRows={2} value={ref} onChange={(e) => setRef(e.target.value)} inputProps={{ 'aria-label': '参考にしたいサイト・イメージ' }} />
          </Box>
        </InputWindow>
        <Box sx={{ p: 3, borderRadius: 4, bgcolor: '#fff', border: `1px solid ${c.border}` }} aria-live="polite">
          <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 2 }}>
            <Typography sx={{ fontWeight: 700 }}>ブランドデザインの整理</Typography>
            <AiBadge />
          </Stack>
          {done ? (
            <Stack spacing={2}>
              {rows.map((r, i) => (
                <motion.div key={`${run}-${r.k}`} initial={reduced ? false : { opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.1, duration: 0.35, ease: tokens.motion.ease }}>
                  <Stack direction="row" spacing={2} alignItems="center">
                    <Typography variant="caption" sx={{ width: 56, flexShrink: 0, fontWeight: 700 }}>{r.k}</Typography>
                    <Box sx={{ minWidth: 0 }}>{r.v}</Box>
                  </Stack>
                </motion.div>
              ))}
            </Stack>
          ) : <RunningBar run={run} ms={ms} label="入力からブランドの方向性を整理しています…" />}
        </Box>
      </Box>
    </SlideFrame>
  );
}

/* 7. 開発体制: 8段階それぞれに AI とヒトのどちらが関わるか（pptx 7枚目。リリースは指示に無いので「ヒト」= 開発担当者が公開） */
type Who = 'human' | 'both' | 'ai';
const STAGE_WHO: Record<string, Who> = {
  hearing: 'human', requirements: 'both', schedule: 'human', build: 'ai', quality: 'both', release: 'human', operation: 'ai', improvement: 'ai',
};
const WHO_VIEW: Record<Who, { label: string; tone: 'neutral' | 'primary' | 'accent'; icon: ReactNode }> = {
  human: { label: 'ヒト', tone: 'neutral', icon: <User size={13} /> },
  both: { label: 'ヒト×AI', tone: 'primary', icon: <UserCheck size={13} /> },
  ai: { label: 'AI', tone: 'accent', icon: <Bot size={13} /> },
};
function FlowSlide() {
  return (
    <SlideFrame eyebrow="全体の流れ" title="AI×プロエンジニアによる開発体制で、オールユースのサイト構築を実現。" lead="段階ごとに「承認」を挟むので、顧客と制作者の認識がずれません。">
      <Stack direction="row" spacing={1} sx={{ mb: 2, flexWrap: 'wrap', rowGap: 1, [SHORT]: { mb: 1 }, [TINY]: { mb: 0.5 } }} aria-label="凡例">
        {(['human', 'both', 'ai'] as Who[]).map((w) => <StatusPill key={w} tone={WHO_VIEW[w].tone} dot={false} icon={WHO_VIEW[w].icon}>{WHO_VIEW[w].label}</StatusPill>)}
        <Typography variant="caption" sx={{ alignSelf: 'center' }}>… その段階を担う主体</Typography>
      </Stack>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', md: 'repeat(3, 1fr)', lg: 'repeat(4, 1fr)' }, gap: 2, [SHORT]: { gap: 1.5 }, [SHORTER]: { gap: 1 } }}>
        {STAGES.map((s, i) => {
          const w = WHO_VIEW[STAGE_WHO[s.id] ?? 'human'];
          return (
            <motion.div key={s.id} initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 + i * 0.1, duration: 0.4, ease: tokens.motion.ease }}>
              <Box sx={{ p: 2.5, borderRadius: 4, bgcolor: '#fff', border: `1px solid ${c.border}`, boxShadow: tokens.shadow.sm, height: '100%', [SHORT]: { p: 2 }, [SHORTER]: { p: 1.5 }, [TINY]: { p: 1.25 } }}>
                <Stack direction="row" justifyContent="space-between" alignItems="center">
                  <Box sx={{ width: 40, height: 40, borderRadius: '12px', background: tokens.aiGradient, color: '#fff', display: 'grid', placeItems: 'center', fontWeight: 750, [SHORTER]: { width: 32, height: 32 } }}>{s.no}</Box>
                  <StatusPill tone={w.tone} dot={false} icon={w.icon}>{w.label}</StatusPill>
                </Stack>
                <Typography sx={{ fontSize: 20, fontWeight: 700, mt: 2, [SHORT]: { fontSize: 18, mt: 1 }, [SHORTER]: { fontSize: 16, mt: 0.5 } }}>{s.label}</Typography>
                <Typography variant="overline">{s.en}</Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mt: 1, [SHORT]: { fontSize: 13, mt: 0.5 }, [SHORTER]: { fontSize: 12, lineHeight: 1.4 }, [TINY]: { display: 'none' } }}>{s.description}</Typography>
                {/* 段階の作業（2026-12-08 会議: プレゼンでは納品・検品・リリース・運用・改善まで全体を見せる） */}
                <Box component="ul" aria-label={`${s.label}の作業`} sx={{ m: 0, mt: 1.25, pl: 2.25, display: 'grid', gap: 0.25, [SHORT]: { mt: 0.75 }, [SHORTER]: { mt: 0.5, gap: 0 } }}>
                  {s.tasks.map((t) => <Typography key={t} component="li" variant="caption" sx={{ color: c.ink, overflowWrap: 'anywhere', [SHORTER]: { fontSize: 11, lineHeight: 1.35 } }}>{t}</Typography>)}
                </Box>
              </Box>
            </motion.div>
          );
        })}
      </Box>
    </SlideFrame>
  );
}

/* 4. デザイン案（簡易のHTML/CSSモック）。中身は選んでいる案件（デザインスタジオと同じ designContext。0.29.5） */
function MiniSite({ id, ctx }: { id: DesignId; ctx: DesignContext }) {
  const v = personalize(DESIGN_VARIANTS.find((d) => d.id === id)!, ctx);
  const [bg, ink, accent, sub] = v.palette;
  const copy = copyFor(ctx, id);
  const lines = (max: number) => copy.headline.slice(0, max).map((l, i, a) => <span key={i}>{l}{i < a.length - 1 && <br />}</span>);
  if (id === 'minimal') {
    return (
      <Box sx={{ bgcolor: bg, color: ink, p: 2, height: '100%' }}>
        <Stack direction="row" justifyContent="space-between" sx={{ fontSize: 9, letterSpacing: '0.2em' }}><span>{ctx.logo.toUpperCase()}</span><span>{ctx.nav.slice(0, 2).join('　')}</span></Stack>
        <Box sx={{ mt: 3, fontFamily: 'serif', fontSize: ctx.coffee ? 18 : 15, lineHeight: 1.5 }}>{ctx.coffee ? <>一杯から、<br />日常を少し特別に。</> : lines(2)}</Box>
        <Box sx={{ mt: 2, height: 70, bgcolor: sub, borderRadius: 0.5 }} />
        <Box sx={{ mt: 1.5, fontSize: 9, borderBottom: `1px solid ${accent}`, display: 'inline-block', color: accent }}>{copy.cta} →</Box>
      </Box>
    );
  }
  if (id === 'creative') {
    return (
      <Box sx={{ bgcolor: bg, color: ink, p: 2, height: '100%', position: 'relative', overflow: 'hidden' }}>
        <Box sx={{ position: 'absolute', right: -30, top: -20, width: 120, height: 120, borderRadius: '50%', bgcolor: sub, opacity: 0.6 }} />
        <Box sx={{ fontSize: 9, fontWeight: 800 }}>{ctx.coffee ? 'MINAMO★COFFEE' : `${ctx.siteName.toUpperCase()}★`}</Box>
        <Box sx={{ mt: 2.5, fontSize: 26, fontWeight: 900, lineHeight: 1, position: 'relative' }}>{ctx.display[0]}<br /><Box component="span" sx={{ color: accent }}>{ctx.display[1]}</Box><br />{ctx.coffee ? 'DAY.' : ctx.display[2]}</Box>
        <Stack direction="row" spacing={0.75} sx={{ mt: 2 }}>
          <Box sx={{ flex: 2, height: 46, bgcolor: accent, borderRadius: 2 }} /><Box sx={{ flex: 1, height: 46, bgcolor: ink, borderRadius: 2 }} />
        </Stack>
      </Box>
    );
  }
  return (
    <Box sx={{ bgcolor: bg, color: ink, p: 2, height: '100%', textAlign: 'center' }}>
      <Box sx={{ fontSize: 9, letterSpacing: '0.3em', color: accent }}>{ctx.siteName.toUpperCase()}</Box>
      <Box sx={{ mt: 1.5, height: 64, bgcolor: sub, borderRadius: 1, border: `1px solid ${accent}55` }} />
      <Box sx={{ mt: 1.5, fontFamily: 'serif', fontSize: ctx.coffee ? 16 : 14 }}>{ctx.coffee ? <>想いを届ける、<br />特別な一杯を。</> : lines(2)}</Box>
      <Box sx={{ mt: 1.5, display: 'inline-block', px: 1.5, py: 0.5, border: `1px solid ${accent}`, color: accent, fontSize: 9 }}>{ctx.coffee ? '法人ギフトを見る' : copy.cta}</Box>
    </Box>
  );
}

function DesignSlide() {
  const [sel, setSel] = useState<DesignId>('creative');
  const { state } = usePresentState();
  const ctx = useMemo(() => designContextFromState(state), [state]);
  return (
    <SlideFrame eyebrow="④ 制作" title="要件から、3つのデザイン案を生成" lead="色違いではなく、レイアウト・書体・構成まで異なる3案。ページごとに顧客と並べて比べ、その場で採用できます。（クリックで選択）">
      {/* 案は A・B・C の 3 つ（2026-11-19 ユーザー指示。デザインスタジオ・お客様ポータルと同じ） */}
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'repeat(3, 1fr)' }, gap: 2.5 }}>
        {offeredVariants().map((d) => {
          const on = sel === d.id;
          return (
            <ButtonBase key={d.id} onClick={() => setSel(d.id)} aria-pressed={on} sx={{ display: 'block', textAlign: 'left', borderRadius: 4, border: `2px solid ${on ? c.primary : c.border}`, bgcolor: '#fff', overflow: 'hidden', boxShadow: on ? tokens.shadow.lg : tokens.shadow.sm, transform: on ? 'translateY(-4px)' : 'none', transition: `all .24s ${tokens.motion.easeCss}` }}>
              <Box sx={{ height: { xs: 180, md: 210 } }}><MiniSite id={d.id} ctx={ctx} /></Box>
              <Box sx={{ p: 2, borderTop: `1px solid ${c.border}` }}>
                <Stack direction="row" justifyContent="space-between" alignItems="center">
                  <Typography sx={{ fontWeight: 700 }}>{d.label}：{d.name}</Typography>
                  {on && <StatusPill tone="primary">選択中</StatusPill>}
                </Stack>
                <Typography variant="caption">{personalize(d, ctx).tagline}</Typography>
              </Box>
            </ButtonBase>
          );
        })}
      </Box>
    </SlideFrame>
  );
}

/* 6. サイト構成と SEO・LLMO/GEO（pptx 6枚目。旧ビフォーアフターの数値の行を外し、見出しに合わせて標準対策を並べる） */
const SEO_MEASURES: { icon: ReactNode; title: string; items: string[] }[] = [
  { icon: <Search size={20} />, title: 'SEO', items: ['ページごとのタイトル・説明文', '見出しの構造とXMLサイトマップ', '表示速度とスマホ対応'] },
  { icon: <Bot size={20} />, title: 'LLMO / GEO', items: ['AIが読み取りやすい構造化データ', 'FAQ・会社情報を一貫した形で記載', '要点が先に伝わる文章の構成'] },
  { icon: <Sparkles size={20} />, title: 'サイトマップ最適化', items: ['目的別の入口に再編', '問い合わせまでの導線を短く', '内部リンクで回遊しやすく'] },
];
function SitemapSeoSlide() {
  const { state } = usePresentState();
  // 営業用の見本スライド。案件のサイトマップがまだ無い（要件定義書の承認前。0.29.4）ときは見本の構成で見せる
  const sitemap = sitemapCreated(state.sitemap) ? state.sitemap : seedSitemap();
  const firstLevel = (v: 'before' | 'after') => {
    const g = sitemap[v];
    const home = g.nodes.find((n) => n.data.kind === 'home');
    const ids = g.edges.filter((e) => e.source === home?.id).map((e) => e.target);
    return g.nodes.filter((n) => ids.includes(n.id));
  };
  const Col = ({ v, title }: { v: 'before' | 'after'; title: string }) => (
    <Box sx={{ p: 2.5, borderRadius: 4, bgcolor: v === 'after' ? '#fff' : c.bgSubtle, border: `1px solid ${v === 'after' ? c.primary : c.border}` }}>
      <StatusPill tone={v === 'after' ? 'primary' : 'neutral'}>{title}</StatusPill>
      <Box sx={{ mt: 2, mx: 'auto', width: 'fit-content', px: 2, py: 0.75, borderRadius: 2, bgcolor: c.ink, color: '#fff', fontSize: 13, fontWeight: 700 }}>トップ</Box>
      <Stack direction="row" sx={{ mt: 2, flexWrap: 'wrap', gap: 1, justifyContent: 'center' }}>
        {firstLevel(v).map((n) => (
          <Box key={n.id} sx={{ px: 1.25, py: 0.75, borderRadius: 2, fontSize: 12, fontWeight: 600, bgcolor: n.data.kind === 'cta' ? c.primary : n.data.kind === 'new' ? c.accentSoft : '#fff', color: n.data.kind === 'cta' ? '#fff' : c.ink, border: `1px solid ${c.border}` }}>
            {n.data.label}
          </Box>
        ))}
      </Stack>
    </Box>
  );
  return (
    <SlideFrame eyebrow="④ 制作 — サイト構成" title="サイトマップの最適化、SEOやLLMO/GEOに対する標準対策も完備" lead="迷わない構造に再編したうえで、検索エンジンにも生成AIの検索にも見つけてもらえる対策を、標準で組み込みます。">
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, gap: 2.5 }}>
        <Col v="before" title="Before：現行サイト" />
        <Col v="after" title="After：最適化後" />
      </Box>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'repeat(3, 1fr)' }, gap: 1.5, mt: 2.5 }}>
        {SEO_MEASURES.map((m, i) => (
          <motion.div key={m.title} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 + i * 0.1, duration: 0.4, ease: tokens.motion.ease }}>
            <Box sx={{ p: 2, borderRadius: 3, bgcolor: '#fff', border: `1px solid ${c.border}`, height: '100%' }}>
              <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: 1 }}>
                <Box sx={{ width: 36, height: 36, borderRadius: '11px', background: tokens.aiGradient, color: '#fff', display: 'grid', placeItems: 'center', flexShrink: 0 }}>{m.icon}</Box>
                <Typography sx={{ fontWeight: 700, flex: 1 }}>{m.title}</Typography>
                <StatusPill tone="success" dot={false}>標準</StatusPill>
              </Stack>
              <Stack spacing={0.5}>
                {m.items.map((t) => (
                  <Stack key={t} direction="row" spacing={0.75} alignItems="center">
                    <Box sx={{ color: c.success, display: 'flex' }}><Check size={14} strokeWidth={3} /></Box>
                    <Typography variant="body2">{t}</Typography>
                  </Stack>
                ))}
              </Stack>
            </Box>
          </motion.div>
        ))}
      </Box>
    </SlideFrame>
  );
}

/* 8. 改善 */
function ImproveSlide() {
  const { state } = usePresentState();
  // 営業資料の見本は MINAMO COFFEE のまま（診断は 0.30.0 から案件ごとなので、選んでいる案件ではなく p1 の分を読む）
  const latest = workOf(state, CLIENT_PROJECT_ID).diagnoses[0];
  const cycles = ['リニューアル', '4か月後', '8か月後', '12か月後'];
  return (
    <SlideFrame eyebrow="⑧ 改善" title="4か月ごとに、AIが自動で改善提案" lead="8カテゴリー60問でサイトを診断し、改善レポートを自動でお届け。実数値を含む詳しい分析もご相談いただけます。">
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '280px 1fr' }, gap: 3, alignItems: 'center' }}>
        <Stack alignItems="center" spacing={1.5} sx={{ p: 3, borderRadius: 4, bgcolor: '#fff', border: `1px solid ${c.border}` }}>
          <ProgressRing value={latest?.score ?? 0} size={160} stroke={12} color={c.accent} label="AI診断スコア">
            <Box sx={{ textAlign: 'center' }}><Box sx={{ fontSize: 40, fontWeight: 750 }}>{latest?.score ?? '—'}</Box><Box sx={{ fontSize: 12, color: c.muted }}>/ 100</Box></Box>
          </ProgressRing>
          <AiBadge label="診断結果はデモデータ" />
        </Stack>
        <Box>
          <Stack direction="row" sx={{ mb: 3 }}>
            {cycles.map((t, i) => (
              <Box key={t} sx={{ flex: 1, textAlign: 'center' }}>
                <Stack direction="row" alignItems="center">
                  <Box sx={{ flex: 1, height: 2, bgcolor: i === 0 ? 'transparent' : c.accent }} />
                  <Box sx={{ width: 14, height: 14, borderRadius: '50%', bgcolor: c.accent, boxShadow: `0 0 0 4px ${c.accentSoft}` }} />
                  <Box sx={{ flex: 1, height: 2, bgcolor: i === cycles.length - 1 ? 'transparent' : c.accent }} />
                </Stack>
                <Typography variant="caption" sx={{ display: 'block', mt: 1, fontWeight: 600 }}>{t}</Typography>
              </Box>
            ))}
          </Stack>
          <Stack spacing={1}>
            {(latest?.findings ?? []).slice(0, 3).map((f) => (
              <Box key={f.title} sx={{ p: 1.75, borderRadius: 3, bgcolor: '#fff', border: `1px solid ${c.border}` }}>
                <Typography variant="body2" sx={{ fontWeight: 700 }}>{f.title}</Typography>
                <Typography variant="caption">{f.detail}</Typography>
              </Box>
            ))}
          </Stack>
        </Box>
      </Box>
    </SlideFrame>
  );
}

/* 9. AI 運用: お知らせの追加・新規ページの作成（pptx 9枚目で追加。依頼の入力 → AI の下書き） */
const OPS_REQUESTS = [
  {
    key: 'news', icon: <Newspaper size={16} />, chip: 'お知らせを追加', ask: '年末年始の営業時間のお知らせを追加して',
    kind: 'お知らせ', title: '年末年始の営業時間のご案内', body: '12月29日〜1月3日はお休みをいただきます。オンラインショップのご注文は1月4日から順次発送いたします。',
  },
  {
    key: 'page', icon: <FilePlus size={16} />, chip: '新しいページを作成', ask: '法人ギフトの案内ページを新しく作って',
    kind: '新規ページ', title: '法人ギフトのご案内', body: '記念品・ご挨拶に。ロゴ入りのパッケージやのし掛けにも対応します。まずはお気軽にご相談ください。',
  },
] as const;
const OPS_STEPS = ['原稿を作成', 'ページのレイアウトを適用', 'SEOの設定', '公開の準備'];
function AiOpsSlide({ reduced }: { reduced: boolean }) {
  const ms = 1600;
  const { done, run, replay } = useMockRun(reduced, ms);
  const [pick, setPick] = useState(0);
  const r = OPS_REQUESTS[pick];
  const choose = (i: number) => {
    setPick(i);
    replay();
  };
  return (
    <SlideFrame eyebrow="⑦ 運用" title="お知らせの追加や新規ページの作成もAIが全て対応します。" lead="やりたいことを一言伝えるだけ。AIが原稿・レイアウト・SEOまで整え、確認して公開するだけです。">
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1.2fr' }, gap: 3 }}>
        <InputWindow title="AIへの依頼" action={<Stack direction="row" sx={{ flexWrap: 'wrap', gap: 1 }}>
          {OPS_REQUESTS.map((o, i) => <Button key={o.key} variant={i === pick ? 'contained' : 'outlined'} size="small" startIcon={o.icon} onClick={() => choose(i)} aria-pressed={i === pick} disabled={!reduced && !done}>{o.chip}</Button>)}
        </Stack>}>
          <Stack direction="row" spacing={1} justifyContent="flex-end">
            <Box sx={{ px: 2, py: 1.25, borderRadius: '16px 16px 4px 16px', bgcolor: c.primarySoft, maxWidth: '85%' }}>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>{r.ask}</Typography>
            </Box>
          </Stack>
          <Stack direction="row" spacing={1} alignItems="flex-start">
            <AiMark size={28} />
            <Box sx={{ px: 2, py: 1.25, borderRadius: '16px 16px 16px 4px', bgcolor: c.bgSubtle, maxWidth: '85%' }} aria-live="polite">
              <Typography variant="body2">{done ? `「${r.title}」の${r.kind}を下書きしました。内容を確認して公開してください。` : '承知しました。下書きを作っています…'}</Typography>
            </Box>
          </Stack>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ px: 1.5, py: 1, borderRadius: 3, border: `1px solid ${c.border}`, color: c.muted }}>
            <Typography variant="body2" sx={{ flex: 1 }}>例：採用情報のページを追加して</Typography>
            <Send size={16} />
          </Stack>
        </InputWindow>
        <Box sx={{ p: 3, borderRadius: 4, bgcolor: '#fff', border: `1px solid ${c.border}` }}>
          <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 2 }}>
            <Typography sx={{ fontWeight: 700 }}>AIが作成した下書き</Typography>
            <AiBadge />
          </Stack>
          <Stack spacing={1} sx={{ mb: 2 }}>
            {OPS_STEPS.map((s, i) => (
              <Stack key={`${run}-${s}`} direction="row" spacing={1.25} alignItems="center">
                <motion.div initial={reduced ? false : { scale: 0, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ delay: reduced ? 0 : (ms / 1000 / OPS_STEPS.length) * (i + 1) - 0.2, duration: 0.25 }}>
                  <Box sx={{ width: 22, height: 22, borderRadius: '50%', bgcolor: c.success, color: '#fff', display: 'grid', placeItems: 'center' }}><Check size={13} strokeWidth={3} /></Box>
                </motion.div>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>{s}</Typography>
              </Stack>
            ))}
          </Stack>
          {done ? (
            <motion.div key={`${run}-preview`} initial={reduced ? false : { opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35, ease: tokens.motion.ease }}>
              <Box sx={{ p: 2, borderRadius: 3, bgcolor: c.bg, border: `1px solid ${c.border}` }}>
                <Stack direction="row" spacing={1} alignItems="center">
                  <StatusPill tone="accent" dot={false}>{r.kind}</StatusPill>
                  <StatusPill tone="success">公開の準備OK</StatusPill>
                </Stack>
                <Typography sx={{ fontWeight: 700, mt: 1.5 }}>{r.title}</Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>{r.body}</Typography>
              </Box>
            </motion.div>
          ) : <RunningBar run={run} ms={ms} label="原稿とページを作成しています…" />}
        </Box>
      </Box>
    </SlideFrame>
  );
}

/* 10. クロージング（pptx 10枚目: 見出し・選ばれる3つの理由・料金プランのボタン） */
const REASONS: { icon: ReactNode; title: string }[] = [
  { icon: <Zap size={26} />, title: 'ローコストとハイスピードを実現' },
  { icon: <UserCheck size={26} />, title: '人の手による品質の担保' },
  { icon: <ShieldCheck size={26} />, title: '堅牢なセキュリティ' },
];
function ClosingSlide({ live, onReset }: { live: boolean; onReset: () => void }) {
  const navigate = useNavigate();
  return (
    <Box sx={{ maxWidth: 1000, mx: 'auto', textAlign: 'center' }}>
      <Typography component="h2" sx={{ fontSize: { xs: 24, md: 40 }, fontWeight: 750, letterSpacing: '-0.035em', lineHeight: 1.3 }}>
        <Box component="span" sx={gradText}>圧倒的</Box>なサイト運用能力とセキュリティを兼ね備えた<br />新次元CMSでWEBコミュニケーションをサポート
      </Typography>
      <Typography sx={{ fontWeight: 700, mt: { xs: 3, md: 5 }, color: c.primary }}>選ばれる3つの理由</Typography>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(3, 1fr)' }, gap: 2, mt: 2 }}>
        {REASONS.map((r, i) => (
          <motion.div key={r.title} initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 + i * 0.12, duration: 0.4, ease: tokens.motion.ease }}>
            <Stack alignItems="center" spacing={1.5} sx={{ p: 2.5, borderRadius: 4, bgcolor: '#fff', border: `1px solid ${c.border}`, boxShadow: tokens.shadow.sm, height: '100%' }}>
              <Box sx={{ width: 56, height: 56, borderRadius: '18px', background: tokens.aiGradient, color: '#fff', display: 'grid', placeItems: 'center' }}>{r.icon}</Box>
              <Typography variant="overline" sx={{ color: c.primary }}>{`理由 ${i + 1}`}</Typography>
              <Typography sx={{ fontWeight: 700, fontSize: { xs: 16, md: 18 } }}>{r.title}</Typography>
            </Stack>
          </motion.div>
        ))}
      </Box>
      {!live && <Typography sx={{ fontSize: { xs: 15, md: 18 }, color: c.muted, mt: 4 }}>実際に操作して、使い心地をお確かめください。</Typography>}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} justifyContent="center" sx={{ mt: live ? 4 : 3 }}>
        {/* 料金プランは後日（2026-12-02 ユーザー指示）。リンク先ができるまでは押せないボタンで出す */}
        <Button variant="outlined" size="large" disabled aria-label="料金プラン（近日公開）">料金プラン（近日公開）</Button>
        {/* live: 「デモを触る」は live の管理画面（実案件）へ移ってしまい、初期化する demo のデータも無いので出さない */}
        {!live && <>
          <Button variant="contained" size="large" endIcon={<ArrowRight size={18} />} onClick={() => navigate('/')}>デモを触る</Button>
          <Button variant="outlined" size="large" startIcon={<RotateCcw size={17} />} onClick={onReset}>デモデータを初期化</Button>
        </>}
      </Stack>
    </Box>
  );
}

let liveSeed: DemoState | null = null;

/**
 * スライドが読むデータ。demo は DemoStore の状態。live（DemoStoreProvider の外）は初期化した直後の demo と同じ見本データ
 * （createSeedState。保存しない・live の Firestore は読まない）。2026-12-01 ユーザー指示「管理者画面にプレゼンボタンを追加して、内容も一旦一緒で」
 */
function usePresentState(): { state: DemoState; live: boolean } {
  const store = useDemoOptional();
  if (store) return { state: store.state, live: false };
  liveSeed ??= createSeedState();
  return { state: liveSeed, live: true };
}

/** 並びは 2026-12-02 ユーザーの修正指示（CMSプレゼンページ.pptx）の順 */
const TITLES = ['はじめに', 'スピードとコスト', 'AI要件定義', 'デザインヒアリング', 'デザイン案', 'サイト構成・SEO', '開発体制', 'AI改善診断', 'AI運用', 'おわりに'];

/** 営業プレゼンモード（全画面のスライド） */
export default function PresentPage() {
  // プレゼンモードはライト固定（プロジェクター・顧客に見せる画面。白いカードを前提にした配色のため）
  useForceLightMode();
  const navigate = useNavigate();
  // 2026-12-16: ライブ提案は新しいタブで開く（ユーザー指摘）。Auth は sessionStorage 保存（live/firebase.ts）なので、noopener を付けると新しいタブは未ログインになる。
  // 同じ origin への window.open は sessionStorage が引き継がれる（作成時に複製）ので、noopener は付けず、開いた直後に opener を切る。ポップアップが止められたら今のタブで開く
  const openLivePresent = useCallback(() => {
    const url = `${import.meta.env.BASE_URL.replace(/\/$/, '')}/present/live`;
    const w = window.open(url, '_blank');
    if (w) { try { w.opener = null; } catch { /* 無視 */ } } else navigate('/present/live');
  }, [navigate]);
  const reduced = useReducedMotion();
  // ?slide=<キー> で開くスライドを指せる（ライブ提案から戻るとき。slideLink.ts）
  const { search } = useLocation();
  useEffect(() => { if (search) navigate('/present', { replace: true }); }, []); // eslint-disable-line react-hooks/exhaustive-deps -- 読んだら ?slide= を消す（再読込で同じ位置に戻らない）
  const [index, setIndex] = useState(() => initialSlideIndex(search));
  const [dir, setDir] = useState(1);
  const [full, setFull] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const { live } = usePresentState();
  const total = TITLES.length;

  const go = useCallback((n: number) => {
    setIndex((cur) => {
      const next = Math.max(0, Math.min(total - 1, n));
      setDir(next >= cur ? 1 : -1);
      return next;
    });
  }, [total]);

  useEffect(() => {
    const onFs = () => setFull(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (resetOpen) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
      if (e.key === 'ArrowRight' || e.key === 'PageDown' || (e.key === ' ' && t?.tagName !== 'BUTTON')) {
        e.preventDefault();
        go(index + 1);
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        go(index - 1);
      } else if (e.key === 'Escape' && !document.fullscreenElement) {
        navigate('/');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, index, navigate, resetOpen]);

  const toggleFull = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      /* 全画面に対応しない環境ではそのまま表示する */
    }
  };

  const slides = [
    <TitleSlide key="t" />, <SpeedSlide key="s" />, <AnalysisSlide key="a" reduced={reduced} />, <BrandSlide key="br" reduced={reduced} />,
    <DesignSlide key="d" />, <SitemapSeoSlide key="b" />, <FlowSlide key="f" />, <ImproveSlide key="i" />, <AiOpsSlide key="o" reduced={reduced} />,
    <ClosingSlide key="c" live={live} onReset={() => setResetOpen(true)} />,
  ];

  return (
    <Box sx={{ position: 'fixed', inset: 0, display: 'flex', flexDirection: 'column', bgcolor: c.bg, backgroundImage: `radial-gradient(60% 50% at 100% 0%, ${c.accentSoft} 0%, transparent 70%), radial-gradient(50% 50% at 0% 100%, ${c.primarySoft} 0%, transparent 70%)` }}>
      <Stack component="header" direction="row" alignItems="center" spacing={1.5} sx={{ px: { xs: 2, md: 4 }, height: 64, flexShrink: 0, [LANDSCAPE_PHONE]: { height: 52 } }}>
        <BrandLogoPlate />
        <Typography sx={{ fontWeight: 700, fontSize: 14 }} noWrap>アフロ AI CMS</Typography>
        <Typography variant="caption" sx={{ display: { xs: 'none', sm: 'block' } }} noWrap>{index + 1} / {total}・{TITLES[index]}</Typography>
        <Box sx={{ flex: 1 }} />
        {/* その場で要件定義とデザインまで見せる（0.32.0。スライドとは別の画面）。live には /present/petit が無いので出さない */}
        {!live && <Button variant="contained" size="small" startIcon={<ClipboardList size={16} />} onClick={() => navigate('/present/petit')} aria-label="プチ要件定義を始める" sx={{ flexShrink: 0, minWidth: { xs: 44, sm: 64 }, px: { xs: 1.25, sm: 2 }, '& .MuiButton-startIcon': { mr: { xs: 0, sm: 1 }, ml: { xs: 0, sm: -0.5 } } }}>
          <Box component="span" sx={{ display: { xs: 'none', sm: 'inline' } }}>プチ要件定義</Box>
        </Button>}
        {/* live: その場で URL → ヒアリング → 3 案（PRESENT_LIVE_PLAN U6。/present/live。管理者だけ） */}
        {live && <Button variant="contained" size="small" startIcon={<Sparkles size={16} />} onClick={openLivePresent} aria-label="ライブ提案を始める（新しいタブで開く）" sx={{ flexShrink: 0, minWidth: { xs: 44, sm: 64 }, px: { xs: 1.25, sm: 2 }, '& .MuiButton-startIcon': { mr: { xs: 0, sm: 1 }, ml: { xs: 0, sm: -0.5 } } }}>
          <Box component="span" sx={{ display: { xs: 'none', sm: 'inline' } }}>ライブ提案</Box>
        </Button>}
        <Tooltip title={full ? '全画面を終了' : '全画面表示'}>
          <IconButton onClick={toggleFull} aria-label={full ? '全画面を終了' : '全画面表示'}>{full ? <Minimize2 size={18} /> : <Maximize2 size={18} />}</IconButton>
        </Tooltip>
        <Tooltip title="プレゼンを終了（Esc）">
          <IconButton onClick={() => navigate('/')} aria-label="プレゼンを終了"><X size={20} /></IconButton>
        </Tooltip>
      </Stack>

      <Box component="main" aria-live="polite" aria-label={`スライド ${index + 1}：${TITLES[index]}`} sx={{ flex: 1, minHeight: 0, overflowY: 'auto', overflowX: 'hidden', px: { xs: 2, md: 6 }, py: { xs: 2, md: 4 }, display: 'flex' }}>
        <AnimatePresence mode="wait" initial={false} custom={dir}>
          <motion.div
            key={index}
            custom={dir}
            initial={reduced ? false : { opacity: 0, x: dir * 40 }}
            animate={{ opacity: 1, x: 0 }}
            exit={reduced ? { opacity: 1 } : { opacity: 0, x: dir * -40 }}
            transition={{ duration: reduced ? 0 : tokens.motion.slow, ease: tokens.motion.ease }}
            style={{ margin: 'auto 0', width: '100%' }}
          >
            {slides[index]}
          </motion.div>
        </AnimatePresence>
      </Box>

      <Stack
        component="footer" direction="row" alignItems="center" justifyContent="space-between"
        sx={{ px: { xs: 2, md: 4 }, height: 'calc(72px + env(safe-area-inset-bottom))', flexShrink: 0, pb: 'env(safe-area-inset-bottom)', [LANDSCAPE_PHONE]: { height: 'calc(56px + env(safe-area-inset-bottom))' } }}
      >
        <Button variant="outlined" startIcon={<ChevronLeft size={18} />} onClick={() => go(index - 1)} disabled={index === 0} aria-label="前のスライド">
          <Box component="span" sx={{ display: { xs: 'none', sm: 'inline' } }}>前へ</Box>
        </Button>
        {/* スマホは点が指で押せる大きさにならないので、位置を文字で示す（移動は前へ・次へ） */}
        <Typography variant="body2" aria-hidden sx={{ display: { xs: 'block', sm: 'none' }, fontWeight: 600, color: c.muted, fontVariantNumeric: 'tabular-nums', textAlign: 'center', px: 1, minWidth: 0 }} noWrap>
          {index + 1} / {total}・{TITLES[index]}
        </Typography>
        <Stack direction="row" component="nav" aria-label="スライド一覧" sx={{ display: { xs: 'none', sm: 'flex' } }}>
          {TITLES.map((t, i) => (
            <ButtonBase
              key={t}
              onClick={() => go(i)}
              aria-label={`${i + 1}. ${t}`}
              aria-current={i === index ? 'step' : undefined}
              // 見た目の点は小さいまま、押せる範囲は高さ 44px・幅 24px 以上にする
              sx={{ height: 44, minWidth: 24, px: 0.75, borderRadius: 99, '&::before': { content: '""', display: 'block', width: i === index ? 28 : 10, height: 10, borderRadius: 99, bgcolor: i === index ? c.primary : c.borderStrong, transition: `all .24s ${tokens.motion.easeCss}` } }}
            />
          ))}
        </Stack>
        <Button variant="contained" endIcon={<ChevronRight size={18} />} onClick={() => go(index + 1)} disabled={index === total - 1} aria-label="次のスライド">
          <Box component="span" sx={{ display: { xs: 'none', sm: 'inline' } }}>次へ</Box>
        </Button>
      </Stack>

      <ResetDemoDialog open={resetOpen} onClose={() => setResetOpen(false)} onDone={() => go(0)} />
    </Box>
  );
}
