import { Box, Link, Stack, Typography } from '@mui/material';
import { Fragment } from 'react';
import { PRIVACY_POLICY, type PrivacyPolicyDoc } from '../privacyPolicy';
import { tokens } from '@/theme/tokens';

const URL_RE = /(https?:\/\/[^\s　]+)/g;

/** 段落の中の https:// の URL をリンクにする（文面は privacyPolicy.ts のまま。新しいタブで開く） */
export function linkify(text: string) {
  return text.split(URL_RE).map((part, i) =>
    /^https?:\/\//.test(part)
      ? <Link key={i} href={part} target="_blank" rel="noopener noreferrer" sx={{ wordBreak: 'break-all' }}>{part}</Link>
      : <Fragment key={i}>{part}</Fragment>);
}

/** プライバシーポリシー（ログインした人だけ。ルートは LiveShell の認証の内側）。文面が空なら「文面は準備中です。」 */
export function PrivacyPolicyView({ doc = PRIVACY_POLICY }: { doc?: PrivacyPolicyDoc }) {
  return (
    <Box component="article" sx={{ maxWidth: 760, mx: 'auto', width: '100%' }}>
      <Typography component="h1" variant="h4" sx={{ fontWeight: 700, mb: 0.5 }}>{doc.title || 'プライバシーポリシー'}</Typography>
      {doc.subtitles.map((s) => <Typography key={s} color="text.secondary" sx={{ fontSize: 14 }}>{s}</Typography>)}
      {doc.updatedAt && <Typography color="text.secondary" sx={{ fontSize: 13, mt: 1 }}>最終更新日：{doc.updatedAt}</Typography>}
      {doc.sections.length === 0 ? (
        <Typography sx={{ mt: 3, color: tokens.color.onSurfaceVariant }}>文面は準備中です。</Typography>
      ) : (
        <Stack spacing={3} sx={{ mt: 3 }}>
          {doc.sections.map((s) => (
            <Box key={s.heading} component="section">
              <Typography component="h2" variant="h6" sx={{ fontWeight: 700, mb: 1 }}>{s.heading}</Typography>
              <Stack spacing={1}>
                {s.paragraphs.map((p, i) => <Typography key={i} sx={{ fontSize: 15, lineHeight: 1.9, overflowWrap: 'anywhere' }}>{linkify(p)}</Typography>)}
              </Stack>
            </Box>
          ))}
        </Stack>
      )}
    </Box>
  );
}

export default function LivePrivacyPage() {
  return <PrivacyPolicyView />;
}
