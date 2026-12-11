import { Box, FormControlLabel, Stack, Switch, Typography } from '@mui/material';
import { Sparkles } from 'lucide-react';
import { tokens } from '@/theme/tokens';
import { STUDIO_AI_TARGET_TEXT as T, type StudioAiTargetAccess } from './studioAiUi';

/**
 * サイトマップの編集画面の、ページごとの「デザインを作る」の印（デザインスタジオで AI の 3 案を作る対象か）。
 * 見た目だけ（Firestore・callable に触れない。値と操作は live の画面が渡す）。サイトマップの承認でロックされていても操作できる別の部品
 * （サイトマップの文書・版・hash に書かないため。書き込みは saveStudioAiTargets だけ）。demo では出さない
 */
export function StudioAiTargetToggle({ access, on, isDefault, busy, archived, onChange }: {
  access: Exclude<StudioAiTargetAccess, 'hidden'>;
  on: boolean;
  isDefault: boolean;
  busy: boolean;
  archived: boolean;
  onChange: (next: boolean) => void;
}) {
  const edit = access === 'edit';
  return (
    <Box sx={{ mt: 1.5, pt: 1.5, borderTop: `1px solid ${tokens.color.border}` }} data-testid="studio-ai-target">
      <Stack direction="row" spacing={1} alignItems="center">
        <Sparkles size={15} color={tokens.color.primary} aria-hidden />
        <FormControlLabel
          sx={{ m: 0, flex: 1 }}
          control={<Switch size="small" checked={on} disabled={!edit || busy} onChange={(_, v) => onChange(v)} />}
          label={<Typography variant="body2" sx={{ fontWeight: 650 }}>{T.label}</Typography>}
        />
      </Stack>
      <Typography variant="caption" sx={{ display: 'block' }} role="status">
        {on ? T.hintOn : T.hintOff}{isDefault ? T.hintDefault : T.hintChanged}
      </Typography>
      <Typography variant="caption" sx={{ display: 'block', color: tokens.color.muted }}>
        {T.independent}{!edit ? ` ${archived ? T.archived : T.viewOnly}` : ''}
      </Typography>
    </Box>
  );
}
