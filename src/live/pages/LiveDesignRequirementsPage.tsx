import { Alert, Button, Stack, Typography } from '@mui/material';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { AnswerMeta, AnswerValue } from '@/types';
import { RouteLoader } from '@/components/layout/RouteLoader';
import { BuildFlowNavView } from '@/components/layout/BuildFlowNavView';
import { useToast } from '@/hooks/useToast';
import { useRepositories } from '@/repositories';
import { useProjectRoutes } from '@/features/projects/projectRoutes';
import { DesignRequirementsView } from '@/features/design/DesignRequirementsView';
import { designReqDone } from '@/features/design/designReq';
import { designOverlayAction, designReqEditable, designReqLockedNote, designReqNotices, type DesignViewerRole } from '@/features/design/liveDesignUi';
import { parseAiFlagMode, type AiFlagMode } from '@/features/requirements/aiDraft/aiDraftState';
import { DesignConflictError, DESIGN_CONFLICT_TEXT, normalizeDesignAnswers } from '../design';
import type { ProjectDoc } from '../model';
import { flushDesignSaves, useLiveDesign, useLiveDesignActions, useLiveDesignSaveStatus, useLiveProjects } from '../repositories';
import { useLiveSession } from '../session';
import { LoadError } from './shared';

/** 画面の AI の表示フラグ（VITE_FEATURE_AI_DESIGN。既定 off。表示だけでサーバーの AI_DESIGN_MODE が正） */
const AI_DESIGN_FLAG: AiFlagMode = parseAiFlagMode(import.meta.env.VITE_FEATURE_AI_DESIGN);

/** 保存の後、届いた値が古いままのときに手元の値を重ねておく時間（サイトマップと同じ） */
const OVERLAY_GRACE_MS = 2500;

const errText = (e: unknown) => (e instanceof Error ? e.message : '保存できませんでした。接続を確かめてください');

const sameAnswers = (a: Record<string, string>, b: Record<string, string>) => {
  const ka = Object.keys(a).sort();
  const kb = Object.keys(b).sort();
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && a[k] === b[k]);
};

/**
 * live のデザイン要件定義（管理者 /ai-studio/design/requirements・担当の開発者 /dev/design/requirements。LIVE_DESIGN_IMPL_PLAN U3b・P-1）。
 * 見た目は demo と同じ部品（DesignRequirementsView）に design/requirements の値と保存（callable saveDesignAnswers。1.2 秒まとめ）を渡す。
 * 表示の出し分けだけで、権限の実体は firestore.rules と callable。HearingGate の内側に置く（選んでいる案件）
 */
export default function LiveDesignRequirementsPage() {
  const currentId = useRepositories().projects.useCurrentId();
  const doc = useLiveProjects().data.find((p) => p.id === currentId);
  if (!doc) return null;
  return <LiveDesignRequirements key={doc.id} doc={doc} />;
}

function LiveDesignRequirements({ doc }: { doc: ProjectDoc }) {
  const { account } = useLiveSession();
  const toast = useToast();
  const navigate = useNavigate();
  const routes = useProjectRoutes();
  const pid = doc.id;
  const q = useLiveDesign(pid);
  const saveSt = useLiveDesignSaveStatus(pid);
  const actions = useLiveDesignActions(pid);
  const role = account.role as DesignViewerRole;
  const status = q.summary?.status ?? null;
  const saved = q.requirements;

  /* ---------- 手元の値の重ね（保存の echo で入力が巻き戻らないように。サイトマップと同じ考え） ---------- */
  const [local, setLocal] = useState<Record<string, string> | null>(null);
  const [invalid, setInvalid] = useState<string | null>(null);
  const opened = useRef<number | null>(null);
  if (!local) opened.current = saved?.editSeq ?? null;
  const handledConflict = useRef<Error | null>(null);
  const toastedError = useRef<Error | null>(null);
  const conflict = saveSt.error instanceof DesignConflictError && saveSt.error !== handledConflict.current;
  const equal = !!local && !!saved && sameAnswers(normalizeDesignAnswers(local), saved.answers);
  const overlay = designOverlayAction({ hasLocal: !!local, idle: saveSt.idle, error: !!saveSt.error || !!invalid, conflict, equal });
  // （送らなかった不正な値は手元に残す＝error と同じ扱い）

  useEffect(() => {
    if (overlay === 'drop') {
      if (conflict) {
        handledConflict.current = saveSt.error;
        toast(DESIGN_CONFLICT_TEXT.save, 'error');
      }
      setLocal(null);
      // 手元の値を捨てたので、検査で送らなかった入力も手放す（CX-F3）
      setInvalid(null);
      actions.dropRejected();
      return undefined;
    }
    if (overlay === 'grace') {
      const t = window.setTimeout(() => setLocal(null), OVERLAY_GRACE_MS);
      return () => window.clearTimeout(t);
    }
    return undefined;
  }, [overlay, conflict, saveSt.error, toast, actions]);

  // 画面を離れると手元の値は無くなる。検査で送らなかった入力でログアウトを止め続けない（CX-F3。画面にいる間は止める）
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  useEffect(() => () => actionsRef.current.dropRejected(), []);

  useEffect(() => {
    const e = saveSt.error;
    if (!e || e instanceof DesignConflictError || toastedError.current === e) return;
    toastedError.current = e;
    toast(errText(e), 'error');
  }, [saveSt.error, toast]);

  const answers = useMemo<Record<string, string>>(() => local ?? saved?.answers ?? {}, [local, saved]);
  const answersRef = useRef(answers);
  answersRef.current = answers;
  const meta = useMemo<Record<string, AnswerMeta>>(() => {
    const out: Record<string, AnswerMeta> = {};
    for (const [k, m] of Object.entries(saved?.answerMeta ?? {})) if (m.at) out[k] = { by: 'afro', at: m.at };
    return out;
  }, [saved]);

  const editable = designReqEditable({ role, archived: doc.archived, status }) && !!saved;
  const push = useCallback((next: Record<string, string>) => {
    if (opened.current === null) {
      toast('デザイン要件定義の記録を読み込めませんでした。画面を開き直してください', 'error');
      return;
    }
    setLocal(next);
    try {
      // 不正な値（文字数の超過など）は送らない（手元には残し、理由を出す）
      setInvalid(actions.saveAnswers(next, opened.current));
    } catch (e) {
      toast(errText(e), 'error');
    }
  }, [actions, toast]);
  const onChange = useCallback((id: string, v: AnswerValue) => {
    push({ ...answersRef.current, [id]: Array.isArray(v) ? v.join('・') : v });
  }, [push]);

  if (q.loading) return <RouteLoader label="デザイン要件定義" />;
  if (q.error) return <LoadError what="デザイン要件定義" />;

  const sitemapApproved = doc.sitemap?.status === 'approved';
  const lockedNote = designReqLockedNote({ role, archived: doc.archived, status });
  const notices = editable ? designReqNotices(AI_DESIGN_FLAG, role) : [];

  return (
    <DesignRequirementsView
      answers={answers}
      meta={meta}
      editable={editable}
      sitemapApproved={sitemapApproved}
      backTo={routes.detail(pid)}
      nav={<BuildFlowNavView done={{ sitemap: sitemapApproved, designRequirements: designReqDone({ designStatus: status, answers: saved?.answers, loaded: true }), design: status === 'approved' }} />}
      onChange={onChange}
      save={{ snapshot: JSON.stringify(answers), meta, saveNow: () => flushDesignSaves() }}
      onOpenStudio={() => navigate(routes.design)}
      {...(lockedNote ? { description: lockedNote } : {})}
      notice={notices.length ? (
        <Stack spacing={0.5} sx={{ mt: 1.25 }}>
          {notices.map((t) => <Typography key={t} variant="caption" component="p" role="note">{t}</Typography>)}
        </Stack>
      ) : undefined}
      banner={(
        <>
          {invalid && <Alert severity="warning" sx={{ mb: 2 }}>{invalid}</Alert>}
          {saveSt.error && !(saveSt.error instanceof DesignConflictError) && local && (
            <Alert
              severity="error" sx={{ mb: 2 }}
              action={<Button color="inherit" size="small" onClick={() => push(local)}>もう一度保存</Button>}
            >
              {errText(saveSt.error)}
            </Alert>
          )}
        </>
      )}
    />
  );
}
