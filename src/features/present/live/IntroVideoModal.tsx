import { Box, Button, Dialog, IconButton, Stack, Tooltip, Typography } from '@mui/material';
import { ArrowRight, Volume2, VolumeX, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useFullScreenDialog } from '@/hooks/useMediaQueries';
import { tokens } from '@/theme/tokens';
import { INTRO_VIDEO_FILE, INTRO_VIDEO_POSTER, introVideoAutoplay, introVideoReadyLabel, introVideoReplay, type IntroVideoPhase } from './presentLiveModel';

const c = tokens.color;
const SRC = `${import.meta.env.BASE_URL}${INTRO_VIDEO_FILE}`;
const POSTER = `${import.meta.env.BASE_URL}${INTRO_VIDEO_POSTER}`;

/**
 * 3 案の作成待ちに流す紹介動画（2026-12-09 U8。YouTube は使わず、同じオリジンの mp4 を流す）。
 * ヒアリングの送信（押した操作）で開くので、音ありで始めてよい。いつでも閉じられる。
 * 案ができたら「◯案ができました」を出し、押すと閉じて結果（ビフォーアフター）が見える。エラーのときは親が閉じる（introVideoPhase）
 */
export function IntroVideoModal({ phase, readyCount, reducedMotion, onClose }: { phase: IntroVideoPhase; readyCount: number; reducedMotion: boolean; onClose: () => void }) {
  const fullScreen = useFullScreenDialog();
  const ref = useRef<HTMLVideoElement>(null);
  const plays = useRef(0);
  const [muted, setMuted] = useState(false);
  const open = phase !== 'closed';

  // 案ができたら動画は止める（結果の操作に集中させる）
  useEffect(() => { if (phase === 'ready') ref.current?.pause(); }, [phase]);
  useEffect(() => { if (!open) plays.current = 0; }, [open]);

  const onEnded = () => {
    plays.current += 1;
    const v = ref.current;
    if (v && introVideoReplay(plays.current) && phase === 'playing') { v.currentTime = 0; void v.play().catch(() => undefined); }
  };
  const syncMuted = () => { if (ref.current) setMuted(ref.current.muted); };
  const toggleMute = () => { if (ref.current) { ref.current.muted = !ref.current.muted; setMuted(ref.current.muted); } };
  // 自動再生（動きを減らす設定では始めない）。音ありが止められたら（iOS 等）消音で始める。それも止められたら、操作の再生ボタンに任せる
  const startPlay = () => {
    const v = ref.current;
    if (!v || phase !== 'playing' || !introVideoAutoplay(reducedMotion)) return;
    v.play().catch(() => { v.muted = true; setMuted(true); v.play().catch(() => undefined); });
  };

  return (
    <Dialog open={open} onClose={onClose} fullScreen={fullScreen} maxWidth="md" fullWidth aria-labelledby="intro-video-title" PaperProps={{ sx: { bgcolor: c.ink, color: '#fff', backgroundImage: 'none' } }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ px: 2, py: 1, minHeight: 56 }}>
        <Typography id="intro-video-title" sx={{ fontWeight: 700, fontSize: 15, flex: 1 }} noWrap>アフロCMS サービス紹介</Typography>
        <Tooltip title={muted ? '音を出す' : '音を消す'}>
          <IconButton onClick={toggleMute} aria-label={muted ? '音を出す' : '音を消す'} sx={{ color: '#fff', width: 44, height: 44 }}>{muted ? <VolumeX size={20} /> : <Volume2 size={20} />}</IconButton>
        </Tooltip>
        <Tooltip title="閉じる（作成は続きます）">
          <IconButton onClick={onClose} aria-label="動画を閉じる" sx={{ color: '#fff', width: 44, height: 44 }}><X size={20} /></IconButton>
        </Tooltip>
      </Stack>
      <Box sx={{ flex: fullScreen ? 1 : undefined, display: 'flex', alignItems: 'center', bgcolor: '#000', minHeight: 0 }}>
        <Box
          component="video" ref={ref} src={SRC} poster={POSTER} controls playsInline preload="auto" onLoadedData={startPlay} onVolumeChange={syncMuted} onEnded={onEnded}
          aria-label="アフロCMSのサービス紹介動画" sx={{ width: '100%', maxHeight: fullScreen ? '100%' : '70vh', display: 'block', bgcolor: '#000' }}
        />
      </Box>
      <Stack spacing={1.5} alignItems="center" aria-live="polite" sx={{ px: 2, py: 2, textAlign: 'center' }}>
        {phase === 'ready' ? (
          <Button variant="contained" size="large" endIcon={<ArrowRight size={18} />} onClick={onClose} sx={{ minHeight: 48 }}>{introVideoReadyLabel(readyCount)}（結果を見る）</Button>
        ) : (
          <>
            <Typography variant="body2" sx={{ color: 'rgba(255,255,255,.8)' }}>3つのデザイン案を作成中です（4〜5分ほど）。できあがるとここでお知らせします。</Typography>
            <Button onClick={onClose} sx={{ color: '#fff', minHeight: 44 }}>閉じて作成の様子を見る</Button>
          </>
        )}
      </Stack>
    </Dialog>
  );
}
