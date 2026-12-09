import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Box, Button, Collapse, Link, Stack, Typography, useMediaQuery, useTheme } from '@mui/material';
import { ChevronDown, ListTree } from 'lucide-react';
import { SectionTitle, Surface } from '@/components/ui';
import { STAGES } from '@/data/projects';
import { tokens } from '@/theme/tokens';
import { KeyValueRows } from './RequirementsDocSections';
import { buildTocEntries, TOC_ANCHOR, type ReqDocOverviewData, type ReqDocTocSource, type TocEntry, type TocTab } from './reqDocToc';

/**
 * 要件定義書の画面の「全体像」と左の目次（2026-12-08 会議。2026-11-26 の「開閉・目次は作らない」を取り消した）。
 * demo の RequirementsDocPage・live の LiveRequirementsPage・お客様の承認（PortalApprovalPage）が、タブの下の本文をこれで包む。
 * - md 以上: 左に固定の目次（sticky）。xs・sm: 本文の上に開閉の目次
 * - 目次の章の一覧と全体像の中身は、表示中の ReqDocChapters が context へ出す（ひな型の版に追従。章が無い旧版の提案は「全体像」「ヒアリング項目」だけ）
 * - 別のタブにある節（ヒアリング項目）を押したら、タブを切り替えてからそこへ動く
 * - 開発者だけの情報（要確認の数字・編集）は持たない（お客様の承認の画面にも出す）
 */
export interface ReqDocShellData { source: ReqDocTocSource | null; overview: ReqDocOverviewData | null }
const ShellContext = createContext<{ publish: (d: ReqDocShellData | null) => void; clear: () => void } | null>(null);

/** ReqDocChapters が目次・全体像の元を渡す（Shell の外で使われたら何もしない） */
export function usePublishReqDocShell(data: ReqDocShellData | null) {
  const ctx = useContext(ShellContext);
  const key = JSON.stringify(data);
  useEffect(() => {
    if (data) ctx?.publish(data);
    // 「提案」タブを表示したまま章が消えた（旧版・未生成の提案へ変わった）ときだけ消す。別のタブへ移っただけなら目次の章の一覧を残す
    return () => ctx?.clear();
    // key が同じ間は出し直さない
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ctx?.publish]);
}

const TAB_ANCHOR_FALLBACK = TOC_ANCHOR.content;

/** 案件が変わったら前の案件の全体像・目次を持ち越さないよう、projectId で作り直す */
export function ReqDocShell({ projectId, ...rest }: { projectId: string; section: string; onSection: (tab: TocTab) => void; children: ReactNode }) {
  return <ReqDocShellInner key={projectId} {...rest} />;
}

/** ヒアリング項目の節の目印（目次の「ヒアリング項目」の移動先。3 画面で共通） */
export function ReqDocHearingAnchor({ children }: { children: ReactNode }) {
  return <Box id={TOC_ANCHOR.hearing} tabIndex={-1} sx={{ outline: 'none', scrollMarginTop: tokens.layout.topbar + 16 }}>{children}</Box>;
}

function ReqDocShellInner({ section, onSection, children }: { section: string; onSection: (tab: TocTab) => void; children: ReactNode }) {
  const theme = useTheme();
  const isMd = useMediaQuery(theme.breakpoints.up('md'));
  const [data, setData] = useState<ReqDocShellData | null>(null);
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState<string>('overview');
  const pending = useRef<string | null>(null);
  const sectionRef = useRef(section);
  sectionRef.current = section;
  const publish = useCallback((d: ReqDocShellData | null) => setData(d), []);
  const clear = useCallback(() => { if (sectionRef.current === 'proposal') setData(null); }, []);
  const ctx = useMemo(() => ({ publish, clear }), [publish, clear]);
  const entries = useMemo(() => buildTocEntries(data?.source ?? null), [data?.source]);

  const scrollTo = useCallback((anchor: string) => {
    const el = document.getElementById(anchor) ?? document.getElementById(TAB_ANCHOR_FALLBACK);
    if (!el) return;
    const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    // キーボードの利用者が移った先から読み進められるようにする
    if (el.tabIndex < 0) el.tabIndex = -1;
    el.focus({ preventScroll: true });
  }, []);

  // 別のタブへ切り替えた後、描画されてから動く
  useEffect(() => {
    if (!pending.current) return;
    const a = pending.current;
    pending.current = null;
    const id = requestAnimationFrame(() => scrollTo(a));
    return () => cancelAnimationFrame(id);
  }, [section, scrollTo]);

  const go = (e: TocEntry) => (ev: React.MouseEvent) => {
    ev.preventDefault();
    setCurrent(e.key);
    if (!isMd) setOpen(false);
    if (e.tab !== section) { pending.current = e.anchor; onSection(e.tab); return; }
    scrollTo(e.anchor);
  };

  const list = (
    <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, display: 'flex', flexDirection: 'column' }}>
      {entries.map((e) => (
        <Box component="li" key={e.key} sx={e.key === 'cover' || e.key === 'c01' ? { mt: 0.75, pt: 0.75, borderTop: `1px solid ${tokens.color.outlineVariant}` } : undefined}>
          <Link
            href={`#${e.anchor}`} onClick={go(e)} underline="none" aria-current={current === e.key ? 'location' : undefined}
            sx={{
              display: 'block', py: 0.75, px: 1, borderRadius: `${tokens.radius.sm}px`, fontSize: 13, lineHeight: 1.5, minHeight: 32,
              color: current === e.key ? tokens.color.primary : tokens.color.muted, fontWeight: current === e.key ? 700 : 500,
              '&:hover': { bgcolor: tokens.color.surfaceContainerHighest, color: tokens.color.ink },
            }}
          >
            {e.label}
          </Link>
        </Box>
      ))}
    </Box>
  );

  return (
    <ShellContext.Provider value={ctx}>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0,1fr)', md: '220px minmax(0,1fr)' }, columnGap: 3, rowGap: 1.5, alignItems: 'start' }}>
        <Box component="nav" aria-label="目次" sx={{ minWidth: 0, position: { md: 'sticky' }, top: { md: tokens.layout.topbar + 16 }, maxHeight: { md: `calc(100vh - ${tokens.layout.topbar + 32}px)` }, overflowY: { md: 'auto' } }}>
          {!isMd && (
            <Button
              variant="outlined" size="small" fullWidth onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls="reqdoc-toc-list"
              startIcon={<ListTree size={16} />} endIcon={<ChevronDown size={16} style={{ transform: open ? 'rotate(180deg)' : undefined }} />}
              sx={{ justifyContent: 'space-between' }}
            >
              目次
            </Button>
          )}
          <Collapse in={isMd || open} unmountOnExit={false}>
            <Box id="reqdoc-toc-list" sx={{ pt: { xs: 1, md: 0 } }}>
              {isMd && <Typography variant="overline" sx={{ display: 'block', px: 1, mb: 0.5 }}>目次</Typography>}
              {list}
            </Box>
          </Collapse>
        </Box>
        <Box id={TOC_ANCHOR.content} sx={{ minWidth: 0, outline: 'none', scrollMarginTop: tokens.layout.topbar + 16 }}>
          {section === 'proposal' && <ReqDocOverview data={data?.overview ?? null} />}
          {children}
        </Box>
      </Box>
    </ShellContext.Provider>
  );
}

/** 全体像: 案件の範囲・体制（01・02 章の既存の行）と 8 つの段階（STAGES）。文字だけ・新しい項目なし */
function ReqDocOverview({ data }: { data: ReqDocOverviewData | null }) {
  return (
    <Surface id={TOC_ANCHOR.overview} tabIndex={-1} sx={{ mb: 2, outline: 'none', scrollMarginTop: tokens.layout.topbar + 16 }}>
      <SectionTitle title="全体像" sub={<Typography variant="caption">この要件定義書の対象と進め方の要約です。</Typography>} />
      <Stack spacing={2}>
        {data && (
          <>
            <Box>
              <Typography variant="h5" component="h3" sx={{ mb: 0.5 }}>プロジェクトの範囲</Typography>
              <KeyValueRows rows={data.scope.map((l) => ({ k: l.label, v: l.value }))} />
            </Box>
            <Box>
              <Typography variant="h5" component="h3" sx={{ mb: 0.5 }}>体制</Typography>
              <KeyValueRows rows={data.team.map((l) => ({ k: l.label, v: l.value }))} />
            </Box>
          </>
        )}
        <Box>
          <Typography variant="h5" component="h3" sx={{ mb: 0.5 }}>プロジェクトの 8 段階</Typography>
          <Box component="ol" sx={{ m: 0, p: 0, listStyle: 'none' }}>
            {STAGES.map((s) => (
              <Box component="li" key={s.id} sx={{ display: 'grid', gridTemplateColumns: { xs: '28px minmax(0,1fr)', md: '28px 11rem minmax(0,1fr)' }, columnGap: 1, py: 0.75, borderTop: `1px solid ${tokens.color.outlineVariant}`, fontSize: 14 }}>
                <Box sx={{ color: tokens.color.muted, fontWeight: 600 }}>{s.no}</Box>
                <Box sx={{ fontWeight: 600 }}>{s.label}</Box>
                <Box sx={{ color: tokens.color.muted, gridColumn: { xs: '2', md: 'auto' } }}>{s.description}</Box>
              </Box>
            ))}
          </Box>
        </Box>
      </Stack>
    </Surface>
  );
}
