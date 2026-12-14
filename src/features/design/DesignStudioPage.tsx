import {
  Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, FormControlLabel, Radio, RadioGroup, Stack, TextField, Typography,
} from '@mui/material';
import { ArrowLeft, ArrowRight, BadgeCheck, ListTodo, Palette, PenLine, ShieldCheck, Wand2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import { BuildFlowNav } from '@/components/layout/BuildFlowNav';
import { PageHeader, Surface } from '@/components/ui';
import { BUILD_PAGES, offeredVariants } from '@/data/designs';
import { sitemapCreated } from '@/data/sitemap';
import { currentProject, useDemo } from '@/store/DemoStore';
import { useToast } from '@/hooks/useToast';
import { formatDateTime } from '@/services/time';
import { tokens } from '@/theme/tokens';
import { useProjectRoutes } from '@/features/projects/projectRoutes';
import { useQualityDevBy } from '@/features/quality/useQualityDevBy';
import { StudioAiSectionView, type StudioAiVariantShown } from '@/features/studioAi/StudioAiSectionView';
import { PastMemosView, StudioAiVersionView, StudioApprovalArea } from '@/features/studioAi/StudioApprovalArea';
import {
  STUDIO_AI_TEXT as T, STUDIO_AI_VARIANT_NAME, STUDIO_APPROVAL_TEXT as AT, studioAiPageRows, studioAiRunButtons, studioRequestBlocks, type StudioAiPageState,
} from '@/features/studioAi/studioAiUi';
import { PinsSection } from '@/features/studioAi/pins/PinsSection';
import { pinAccessOf } from '@/features/studioAi/pins/pinGeometry';
import type { DesignId } from '@/types';
import { BuildSequence } from './BuildSequence';
import { designBlockers } from './designReq';
import { personalize, useDesignContext } from './designContext';
import { DemoRefineSection } from './DemoRefineSection';
import { DEMO_VARIANT_IDS, demoAfter, demoManifestView, demoVariantHtml, demoVersionRead } from './demoStudioAi';

import { createDemoPinStore, createDemoPinsPort, demoHtmlSha, demoOpenByPage, type DemoPinStore } from './demoPins';

// 営業プレゼンのプチ要件定義（PetitResult）が使う（本体は View。U3a）
export { DeviceToggle } from './DesignStudioView';

/**
 * デザインスタジオ（demo。管理者 /ai-studio/design・開発者 /dev/design。NC-SO-7）。本番（LiveDesignStudioPage）と同じ構成・同じ部品で、通信しない見本。
 * 旧スタジオ（テンプレートの 3 案比較）は出さない。残すのは工程ナビ・ページごとの AI 3 案の区画・承認の区画（依頼・取り下げ・代理承認・下書きに戻す・版の中身）・メモ。
 * AI 案は固定の見本（demoStudioAi.ts。AI は呼ばない。「作る」は 1.5 秒の作成中を見せて同じ案を出す）。承認はお客様ポータルで選ぶ（代理承認はここ）。
 * 表示の出し分けだけで、実体はルール。demo だけ「全ページ構築」（承認の後の次の工程。本番スタジオには無い）を承認の区画の下に置く
 */
type NoteKind = 'withdraw' | 'reopen' | 'proxy';

const NOTE_TEXT: Record<NoteKind, { title: string; body: string; label: string; go: string }> = {
  withdraw: { title: '承認の依頼を取り下げますか？', body: 'お客様の承認待ちを取り下げ、下書きに戻します。直した後にもう一度依頼してください。', label: '取り下げる理由', go: '取り下げる' },
  reopen: { title: '承認済みのデザインを下書きに戻しますか？', body: 'お客様の承認が外れて下書きに戻ります。直した後にもう一度お客様へ承認を依頼してください。', label: '下書きに戻す理由', go: '下書きに戻す' },
  proxy: { title: 'お客様の代わりに承認しますか？', body: 'お客様が選んだ案で、表示しているデザイン案がお客様の承認済みになります。「アフロ（あなたの名前）が代理で承認」と案・理由・日時が承認の履歴に残り、お客様ポータルにも表示されます。', label: '代理で承認する理由', go: '代理で承認する' },
};

const DESCRIPTION = {
  requested: 'お客様へ依頼したデザイン案です。お客様の承認待ちの間は変更できません。直すときは依頼を取り下げてください。',
  approved: 'お客様が承認したデザイン案です。直すときは下書きに戻してください（お客様の承認が外れます）。',
  draft: 'ページごとに AI が作った 3 案をそろえて、お客様へ承認を依頼します。',
} as const;

type Gen = 'ready' | 'running' | 'none';
type Confirm = null | { kind: 'recreate' | 'delete' };

export default function DesignStudioPage() {
  const { state, dispatch } = useDemo();
  const { dev, detail: detailRoute, quality: qualityRoute, cms: cmsRoute, designRequirements: designReqRoute, sitemap: sitemapRoute } = useProjectRoutes();
  const navigate = useNavigate();
  const toast = useToast();
  const devBy = useQualityDevBy();
  const design = state.design;
  const locked = !!design.approvedAt;
  const requested = !!state.approvalRequests?.design;
  const status: 'draft' | 'requested' | 'approved' = locked ? 'approved' : requested ? 'requested' : 'draft';
  // 案は案件ごと（ヒアリング・要件定義書・サイトマップ・デザイン要件定義から。0.29.5）。出す案は A・B・C の 3 つ
  const ctx = useDesignContext();
  const variants = useMemo(() => offeredVariants(design.selected).map((v) => personalize(v, ctx)), [design.selected, ctx]);
  const sitemapOk = !!state.sitemap.approvedAt || locked;
  const missingA = designBlockers(design.answers).length;
  const role = dev ? 'developer' : 'admin';

  /* ---------- ページごとの AI 3 案（見本。本番の LiveStudioAiSection の代わり） ---------- */
  const after = useMemo(
    () => (sitemapOk && sitemapCreated(state.sitemap) ? demoAfter(state.sitemap.after.nodes, state.sitemap.after.edges) : null),
    [sitemapOk, state.sitemap],
  );
  const rows = useMemo(() => studioAiPageRows(after, {}, []), [after]);
  const [gen, setGen] = useState<Record<string, Gen>>({});
  const genOf = (key: string): Gen => gen[key] ?? 'ready';
  const [picked, setPicked] = useState<string | null>(null);
  const selectedKey = picked && rows.some((r) => r.pageKey === picked) ? picked : rows[0]?.pageKey ?? null;
  const sel = rows.find((r) => r.pageKey === selectedKey) ?? null;
  const stateOf = (key: string): StudioAiPageState => ({ status: genOf(key) === 'running' ? 'running' : genOf(key) === 'none' ? 'none' : 'ready', stale: false, expired: false });
  const [busy, setBusy] = useState(false);
  const timers = useRef<number[]>([]);
  useEffect(() => () => { timers.current.forEach((t) => window.clearTimeout(t)); }, []);
  const [confirm, setConfirm] = useState<Confirm>(null);

  /* ---------- ピン（本番と同じ部品。デモはブラウザの localStorage に持つ。権限の判定表は本番と同じ pinPolicy） ---------- */
  const projectId = currentProject(state).id;
  const pinStore = useMemo<DemoPinStore>(() => createDemoPinStore(typeof window === 'undefined' ? null : window.localStorage, `afro-cms-demo:pins:${projectId}`), [projectId]);
  useSyncExternalStore(pinStore.subscribe, pinStore.version, pinStore.version);
  const pinRole = dev ? 'internal' as const : 'admin' as const;
  const verStatusRef = useRef<'requested' | 'approved' | 'other'>('other');
  verStatusRef.current = status === 'approved' ? 'approved' : status === 'requested' ? 'requested' : 'other';
  const versionShaRef = useRef<(ctx: string, pageKey: string, variant: string) => string | null>(() => null);
  const mkPort = (previousUpTo: number | null) => createDemoPinsPort({
    store: pinStore, projectId, role: pinRole, previousUpTo, versionInfo: () => ({ status: verStatusRef.current, current: true }),
    versionSha: (c, k, v) => versionShaRef.current(c, k, v),
  });
  // 作業中の画面は今の版（第 1 版。依頼後だけ存在）まで、版の画面はその 1 つ前（第 1 版なので無し）まで「前の版のピン」を読む（本番と同じ前提）
  const workPinPort = useMemo(mkPort.bind(null, status === 'draft' ? null : 1), [pinStore, projectId, pinRole, status === 'draft']); // eslint-disable-line react-hooks/exhaustive-deps
  const versionPinPort = useMemo(mkPort.bind(null, 0), [pinStore, projectId, pinRole]); // eslint-disable-line react-hooks/exhaustive-deps
  const openByPage = demoOpenByPage(pinStore);

  const start = () => {
    if (!sel) return;
    const key = sel.pageKey;
    setConfirm(null);
    setBusy(true);
    setGen((g) => ({ ...g, [key]: 'running' }));
    toast('AI が 3 案を作り始めました');
    timers.current.push(window.setTimeout(() => {
      setGen((g) => ({ ...g, [key]: 'ready' }));
      setBusy(false);
      toast('3 案ができました', 'ai');
    }, 1500));
  };
  const remove = () => {
    if (!sel) return;
    setGen((g) => ({ ...g, [sel.pageKey]: 'none' }));
    setConfirm(null);
    toast('このページの AI 案を消しました');
  };

  const state0 = sel ? stateOf(sel.pageKey) : { status: 'none' as const, stale: false, expired: false };
  const anyRunning = rows.some((r) => genOf(r.pageKey) === 'running');
  const buttons = studioAiRunButtons({
    role, archived: false, enabled: true, canGenerate: true, sitemapApproved: sitemapOk, targetOn: sel?.target === 'on', state: state0,
    anyRunning: anyRunning && state0.status !== 'running', busy, nodeExists: !!sel && sel.target !== 'orphan', stitchFull: false,
  });
  const shown: StudioAiVariantShown[] = DEMO_VARIANT_IDS.map((id) => {
    const v = variants.find((x) => x.id === id);
    const ok = !!sel && !!v && genOf(sel.pageKey) === 'ready';
    return {
      id: id as StudioAiVariantShown['id'], last: ok ? 'ready' : genOf(sel?.pageKey ?? '') === 'running' ? 'generating' : null, errorCode: null,
      html: ok && v && sel ? demoVariantHtml(v, ctx, sel.label, sel.path) : null,
      invalid: false, hasPrev: false,
      check: ok ? { checkStatus: 'ok', checkCodes: [], check: { reflects: 'ok', concerns: [], unknownFacts: [] } } : null,
    };
  });

  /* ---------- 承認の区画 ---------- */
  const onRows = rows.filter((r) => r.target === 'on');
  const pageBlocks = onRows.flatMap((r) => (genOf(r.pageKey) === 'ready' ? [] : [`${r.label}: ${genOf(r.pageKey) === 'running' ? 'いま AI が作っています' : 'まだ AI 案を作っていません'}`]));
  const blocks = studioRequestBlocks({
    role, affiliation: 'internal', archived: false, reqApproved: state.requirements.status === 'approved' || locked, sitemapApproved: sitemapOk, missingA, aiEnabled: true, aiLoading: false,
    pageBlocks: onRows.length === 0 ? ['デザインを作るページがありません（サイトマップの「デザインを作る」をオンにしてください）'] : pageBlocks,
  });
  const canRequest = status === 'draft';
  const rev = 1;
  const manifest = useMemo(
    () => demoManifestView(variants, onRows.map((r) => ({ pageKey: r.pageKey, label: r.label, path: r.path })), rev),
    [variants, onRows],
  );
  const [versionPage, setVersionPage] = useState<string | null>(null);
  const curVersionPage = manifest.pages.find((p) => p.pageKey === versionPage) ?? manifest.pages[0];
  const versionRead = useMemo(
    () => (curVersionPage ? demoVersionRead(variants, ctx, curVersionPage) : null),
    [variants, ctx, curVersionPage],
  );
  versionShaRef.current = (_c, pk, v) => { const pg = manifest.pages.find((x) => x.pageKey === pk); const r = pg ? demoVersionRead(variants, ctx, pg).variants[v as DesignId] : undefined; return r && r.ok ? r.sha : null; };
  const selectedVariant = variants.find((v) => v.id === design.selected);
  // 手直し（デモ。U12）: 承認済みの案の各ページの見本。手直しはこの画面の表示だけ（保存しない）
  const refinePages = useMemo(
    () => (selectedVariant ? onRows.map((r) => ({ pageKey: r.pageKey, label: r.label, html: demoVariantHtml(selectedVariant, ctx, r.label, r.path) })) : []),
    [selectedVariant, onRows, ctx],
  );
  const approvedText = locked
    ? `お客様が承認しました。案: ${design.selected ? `${STUDIO_AI_VARIANT_NAME[design.selected]}「${selectedVariant?.name ?? ''}」` : ''}・${formatDateTime(design.approvedAt)}・第 ${rev} 版`
    : undefined;
  const versionNode: ReactNode = status !== 'draft' && versionRead && curVersionPage
    ? <StudioAiVersionView view={manifest} pageKey={curVersionPage.pageKey} onPage={setVersionPage} read={{ loading: false, read: versionRead }}
      pins={{
        port: versionPinPort, projectId, showPrevious: true,
        access: pinAccessOf({ role: pinRole, mode: 'on', ctx: `r${rev}`, archived: false, version: { customerVisible: true, status: verStatusRef.current, current: true } }),
        unresolved: openByPage[curVersionPage.pageKey] ?? 0,
      }} />
    : undefined;

  const [confirmRequest, setConfirmRequest] = useState(false);
  const [ack, setAck] = useState(false);
  useEffect(() => { if (!confirmRequest) setAck(false); }, [confirmRequest]);
  const [note, setNote] = useState<NoteKind | null>(null);
  const [noteText, setNoteText] = useState('');
  const [proxyVariant, setProxyVariant] = useState<DesignId | null>(null);
  const openNote = (kind: NoteKind) => { setNoteText(''); setProxyVariant(null); setNote(kind); };
  const reason = noteText.trim();
  const noteError = !reason ? '理由を入力してください' : note === 'proxy' && !proxyVariant ? 'お客様が選んだ案を選んでください' : null;
  const t = note ? NOTE_TEXT[note] : null;
  const submitNote = () => {
    if (!note || noteError) return;
    if (note === 'withdraw') { dispatch({ type: 'withdrawDesignRequest', reason }); toast('お客様への承認の依頼を取り下げました'); }
    else if (note === 'reopen') { dispatch({ type: 'reopenDesign', reason }); toast('デザインを下書きに戻しました。直した後にもう一度お客様へ承認を依頼してください'); }
    else if (proxyVariant) { dispatch({ type: 'proxyApproveDesign', id: proxyVariant, reason }); toast('デザインを代理で承認しました'); }
    setNote(null);
  };

  // 全ページ構築（demo だけ。承認の後の次の工程）
  const [building, setBuilding] = useState(false);
  const accent = selectedVariant?.palette[2] ?? tokens.color.primary;
  const buildArea = locked ? (
    <Surface sx={{ mt: 3 }} data-testid="demo-build-area">
      {design.buildCompletedAt ? (
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }}>
          <Box sx={{ width: 48, height: 48, borderRadius: 3, bgcolor: tokens.color.successSoft, color: tokens.color.success, display: 'grid', placeItems: 'center', flexShrink: 0 }}><BadgeCheck size={24} /></Box>
          <Box sx={{ flex: 1 }}>
            <Typography variant="h4" component="h2">全 {BUILD_PAGES.length} ページの構築が完了しました</Typography>
            <Typography variant="body2" color="text.secondary">{selectedVariant?.name}デザインで構築 · {formatDateTime(design.buildCompletedAt)}（シミュレーション）。次は品質チェックとページ編集へ。</Typography>
          </Box>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            {dev ? (
              <Button variant="outlined" startIcon={<ListTodo size={16} />} onClick={() => navigate('/dev/tasks')}>構築タスクへ</Button>
            ) : (
              <Button variant="outlined" startIcon={<PenLine size={16} />} onClick={() => navigate(cmsRoute)}>CMSで編集</Button>
            )}
            <Button variant="contained" startIcon={<ShieldCheck size={16} />} onClick={() => navigate(qualityRoute)}>品質チェックへ</Button>
          </Stack>
        </Stack>
      ) : building ? (
        <BuildSequence accent={accent} onDone={() => { dispatch({ type: 'completeBuild', devBy }); toast('全ページを構築しました', 'ai'); setBuilding(false); }} />
      ) : (
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }}>
          <Box sx={{ flex: 1 }}>
            <Typography variant="h4" component="h2">全ページの構築</Typography>
            <Typography variant="body2" color="text.secondary">承認されたデザインで、全 {BUILD_PAGES.length} ページを構築します（シミュレーション）。</Typography>
          </Box>
          {dev ? (
            <Typography variant="body2" color="text.secondary" role="status">全ページ構築は管理者画面で行います</Typography>
          ) : (
            <Button size="large" variant="contained" endIcon={<ArrowRight size={18} />} onClick={() => { dispatch({ type: 'startBuild' }); setBuilding(true); }}
              sx={{ background: tokens.aiGradient, '&:hover': { background: tokens.aiGradient, filter: 'brightness(1.06)' } }}>
              全ページ構築へ進む
            </Button>
          )}
        </Stack>
      )}
    </Surface>
  ) : null;

  const dlg = confirm ? {
    recreate: { title: T.confirmRecreateTitle, body: T.confirmRecreateBody, go: '作り直す', danger: false, act: start },
    delete: { title: T.confirmDeleteTitle, body: T.confirmDeleteBody, go: '消す', danger: true, act: remove },
  }[confirm.kind] : null;

  return (
    <>
      <Box>
        {/* 開発者画面の /dev/design はメニュー項目「デザイン」の画面なので戻る導線を出さない（2026-11-16） */}
        {!dev && (
          <Box>
            <Button component={RouterLink} to={detailRoute(currentProject(state).id)} size="small" startIcon={<ArrowLeft size={16} />} sx={{ mb: 2, ml: -1 }}>プロジェクト詳細</Button>
          </Box>
        )}
        <BuildFlowNav />
        <PageHeader
          eyebrow="④ 制作"
          icon={<Wand2 size={14} />}
          title="ページごとに、3つのデザイン案をお客様へ"
          description={DESCRIPTION[status]}
          actions={sitemapOk ? (
            <Button variant="outlined" size="small" startIcon={<Palette size={15} />} onClick={() => navigate(designReqRoute)}>デザイン要件定義</Button>
          ) : undefined}
        />
        {!sitemapOk && (
          <Alert severity="info" sx={{ mb: 2 }}>サイトマップのお客様承認の後に作れます。
            <Button size="small" onClick={() => navigate(sitemapRoute)}>サイトマップを開く</Button>
          </Alert>
        )}
        {/* ページごとの AI 3 案と、その下の承認の区画（本番と同じ部品） */}
        <StudioAiSectionView
          rows={rows} selectedKey={selectedKey} onSelect={setPicked} stateOf={stateOf}
          variants={shown} variantsLoading={false} siteText="read"
          buttons={buttons} busy={busy}
          usage={role === 'admin' ? { monthJpy: 640, stitch: { total: 12, ceiling: 60, studio: 12 } } : null}
          canResetStyle={false}
          onCreate={() => { if (buttons.kind === 'recreate') setConfirm({ kind: 'recreate' }); else start(); }}
          onDelete={() => setConfirm({ kind: 'delete' })}
          canPurge={false}
          onResetStyle={() => undefined}
          onPurge={() => undefined}
          pins={sel && shown.some((v) => v.html !== null) ? (
            <PinsSection
              port={workPinPort} projectId={projectId} ctx="work" pageKey={sel.pageKey} testId="studio-work-pins" showPrevious
              variants={shown.map((v) => ({ id: v.id, name: STUDIO_AI_VARIANT_NAME[v.id], html: v.html, curSha: v.html ? demoHtmlSha(v.html) : null }))}
              access={pinAccessOf({ role: pinRole, mode: 'on', ctx: 'work', archived: false })}
              unresolved={openByPage[sel.pageKey] ?? 0}
            />
          ) : null}
        />
        <StudioApprovalArea
          status={status}
          approvedText={approvedText}
          sitemapNote={null}
          version={versionNode}
          after={locked && selectedVariant ? <DemoRefineSection pages={refinePages} /> : undefined}
          differs={false}
          request={{ show: canRequest, blocks, busy: false, onClick: () => setConfirmRequest(true) }}
          actions={{
            withdraw: status === 'requested' ? () => openNote('withdraw') : null,
            proxy: status === 'requested' ? () => openNote('proxy') : null,
            reopen: status === 'approved' && !design.buildStartedAt ? () => openNote('reopen') : null,
            busy: false,
          }}
        />
        {buildArea}
        <PastMemosView notes={design.memos ?? {}} />
      </Box>

      {confirm && dlg && (
        <Dialog open onClose={() => setConfirm(null)} maxWidth="xs" fullWidth aria-labelledby="studio-ai-confirm-title">
          <DialogContent sx={{ pt: 3 }}>
            <Typography id="studio-ai-confirm-title" variant="h3" sx={{ mb: 1 }}>{dlg.title}</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>{dlg.body}</Typography>
            <Typography variant="caption" sx={{ display: 'block' }}>{T.stitchRemains}</Typography>
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 3, gap: 1 }}>
            <Button variant="outlined" onClick={() => setConfirm(null)}>キャンセル</Button>
            <Button variant="contained" color={dlg.danger ? 'error' : 'primary'} onClick={dlg.act}>{dlg.go}</Button>
          </DialogActions>
        </Dialog>
      )}
      {confirmRequest && (
        <Dialog open onClose={() => setConfirmRequest(false)} maxWidth="xs" fullWidth aria-labelledby="design-request-title">
          <DialogContent sx={{ pt: 3 }}>
            <Typography id="design-request-title" variant="h3" sx={{ mb: 1 }}>{AT.confirmTitle}</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>{AT.confirmBody}</Typography>
            <FormControlLabel control={<Checkbox checked={ack} onChange={(e) => setAck(e.target.checked)} />} label={AT.ackLabel} />
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 3, gap: 1 }}>
            <Button variant="outlined" onClick={() => setConfirmRequest(false)}>キャンセル</Button>
            <Button
              variant="contained" disabled={!ack || blocks.length > 0}
              onClick={() => { dispatch({ type: 'requestApproval', key: 'design', devBy }); toast(AT.done); setConfirmRequest(false); }}
            >{AT.confirmGo}</Button>
          </DialogActions>
        </Dialog>
      )}
      {note && t && (
        <Dialog open onClose={() => setNote(null)} maxWidth="xs" fullWidth aria-labelledby="design-note-title">
          <DialogContent sx={{ pt: 3 }}>
            <Typography id="design-note-title" variant="h3" sx={{ mb: 1 }}>{t.title}</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{t.body}</Typography>
            {note === 'proxy' && (
              <Box sx={{ mb: 2 }}>
                <Typography variant="body2" sx={{ fontWeight: 650 }} id="design-proxy-variant">お客様が選んだ案</Typography>
                <RadioGroup aria-labelledby="design-proxy-variant" value={proxyVariant ?? ''} onChange={(e) => setProxyVariant(e.target.value as DesignId)}>
                  {variants.map((v) => <FormControlLabel key={v.id} value={v.id} control={<Radio size="small" />} label={`${STUDIO_AI_VARIANT_NAME[v.id]}「${v.name}」`} />)}
                </RadioGroup>
              </Box>
            )}
            <TextField
              label={t.label} required fullWidth size="small" autoFocus value={noteText}
              onChange={(e) => setNoteText(e.target.value)} helperText={`この理由はお客様に見えます（${reason.length}/200字）`}
              inputProps={{ maxLength: 200 }}
            />
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 3, gap: 1 }}>
            <Button variant="outlined" onClick={() => setNote(null)}>キャンセル</Button>
            <Button variant="contained" disabled={!!noteError} onClick={submitNote}>{t.go}</Button>
          </DialogActions>
        </Dialog>
      )}
    </>
  );
}
