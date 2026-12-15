import { Box, Button, Collapse, Stack, Typography } from '@mui/material';
import { ArrowLeft, Bot, Check, FileCode, RefreshCw, SearchCheck, Sparkles } from 'lucide-react';
import { Link as RouterLink } from 'react-router-dom';
import { useState } from 'react';
import { useToast } from '@/hooks/useToast';
import { tokens } from '@/theme/tokens';
import { AiBadge, PageHeader, ProgressRing, SectionTitle, StatusPill, Surface } from '@/components/ui';

/**
 * AI SEO対策（2026-12-11 ユーザー指示「張りぼてでいいから、CMSにAI SEO対策を追加して」）。
 * 見た目だけのモック: 数値・提案はすべて固定の見本で、診断・反映はどこにも送らない（DemoStore にも保存しない）。
 * 本実装（実際の診断・AI 検索の計測・サイトへの反映）は未着手。2026-12-11 ユーザー判断で live にもこのまま出す（/seo・/dev/seo）。
 */

type Severity = 'high' | 'mid' | 'low';

interface Proposal {
  id: string;
  page: string;
  path: string;
  issue: string;
  severity: Severity;
  kind: string;
  before: string;
  after: string;
}

const SEVERITY: Record<Severity, { label: string; tone: 'danger' | 'warning' | 'info' }> = {
  high: { label: '優先度 高', tone: 'danger' },
  mid: { label: '優先度 中', tone: 'warning' },
  low: { label: '優先度 低', tone: 'info' },
};

const ENGINES = [
  { name: 'Google AI Overviews', state: 'cited' as const, note: '「おすすめ」の質問で 3 件中 2 件に引用' },
  { name: 'ChatGPT 検索', state: 'cited' as const, note: '店名で質問すると公式サイトを出典に表示' },
  { name: 'Gemini', state: 'partial' as const, note: '口コミサイトが優先され、公式サイトは補足のみ' },
  { name: 'Perplexity', state: 'none' as const, note: '営業時間・所在地を読み取れず、引用なし' },
];

const ENGINE_STATE = {
  cited: { label: '引用あり', tone: 'success' as const },
  partial: { label: '一部', tone: 'warning' as const },
  none: { label: '引用なし', tone: 'danger' as const },
};

function proposalsOf(siteName: string, industry: string): Proposal[] {
  return [
    {
      id: 'top-title', page: 'トップ', path: '/', severity: 'high', kind: 'タイトル・説明文',
      issue: 'タイトルに地域名と業種が無く、AI が「何のサイトか」を要約しにくい',
      before: `<title>${siteName}</title>`,
      after: `<title>${siteName}｜${industry}の公式サイト</title>\n<meta name="description" content="${siteName}（${industry}）の公式サイト。サービス内容・アクセス・お問い合わせはこちら。">`,
    },
    {
      id: 'access-schema', page: 'アクセス', path: '/access', severity: 'high', kind: '構造化データ',
      issue: '所在地・営業時間が画像の中にあり、AI 検索が読み取れない',
      before: '（構造化データなし。営業時間は画像）',
      after: `{\n  "@context": "https://schema.org",\n  "@type": "LocalBusiness",\n  "name": "${siteName}",\n  "openingHours": "Mo-Su 09:00-19:00",\n  "address": { "@type": "PostalAddress", "addressRegion": "（都道府県）" }\n}`,
    },
    {
      id: 'faq', page: 'よくある質問', path: '/faq', severity: 'mid', kind: 'FAQ 構造化',
      issue: '質問と答えが 1 つの段落にまとまっていて、AI の回答に引用されにくい',
      before: '<p>Q. 予約はできますか？ A. はい、お電話で…</p>',
      after: '<h3>予約はできますか？</h3>\n<p>はい。お電話またはWebフォームで前日までご予約いただけます。</p>\n（＋ FAQPage の構造化データ）',
    },
    {
      id: 'menu-alt', page: 'メニュー', path: '/menu', severity: 'mid', kind: '画像の代替テキスト',
      issue: '写真 14 枚に代替テキストが無い',
      before: '<img src="menu-01.jpg">',
      after: `<img src="menu-01.jpg" alt="${siteName}の様子（AI が写真から作成）">`,
    },
    {
      id: 'news-date', page: 'お知らせ', path: '/news', severity: 'low', kind: '更新日の明記',
      issue: '記事に更新日が無く、AI が新しい情報か判断できない',
      before: '<article>…</article>',
      after: '<article>\n  <time datetime="2026-12-01">2026年12月1日 更新</time>…\n</article>',
    },
  ];
}

const LLMS_TXT = (siteName: string, industry: string) => `# ${siteName}\n\n> ${industry}の公式サイトです。\n\n## 主なページ\n- [メニュー](/menu): サービス・メニューと価格\n- [アクセス](/access): 所在地・営業時間・駐車場\n- [よくある質問](/faq): 予約・料金・支払い方法\n- [お知らせ](/news): 新着情報・休業日のお知らせ`;

function Kpi({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <Surface>
      <Typography variant="subtitle2">{label}</Typography>
      <Typography sx={{ fontSize: { xs: 28, md: 34 }, fontWeight: 740, letterSpacing: '-0.03em', mt: 1, lineHeight: 1.1 }}>{value}</Typography>
      <Typography variant="caption" sx={{ display: 'block', mt: 1 }}>{sub}</Typography>
    </Surface>
  );
}

function CodeBox({ label, text, tone }: { label: string; text: string; tone: 'before' | 'after' }) {
  return (
    <Box sx={{ minWidth: 0 }}>
      <Typography variant="caption" sx={{ fontWeight: 700, color: tone === 'after' ? tokens.color.successInk : tokens.color.muted }}>{label}</Typography>
      <Box component="pre" sx={{
        m: 0, mt: 0.5, p: 1.5, borderRadius: '12px', fontSize: 12, lineHeight: 1.6, whiteSpace: 'pre-wrap', wordBreak: 'break-all',
        bgcolor: tone === 'after' ? tokens.color.successSoft : tokens.color.bgSubtle, color: tone === 'after' ? tokens.color.successInk : tokens.color.inkSoft,
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      }}>{text}</Box>
    </Box>
  );
}

/** AI SEO の見た目（demo・live 共通。store を読まない） */
export function AiSeoView({ siteName, industry, detailTo }: { siteName: string; industry: string; /** プロジェクト詳細へ戻る行き先（インサイトの戻る導線と同じ。2026-12-15） */ detailTo: string }) {
  const project = { siteName, industry };
  const toast = useToast();
  const proposals = proposalsOf(project.siteName, project.industry);
  const [open, setOpen] = useState<string | null>(proposals[0].id);
  const [applied, setApplied] = useState<Set<string>>(new Set());
  const [running, setRunning] = useState(false);
  const [llmsOpen, setLlmsOpen] = useState(false);
  const score = Math.min(100, 72 + applied.size * 4);

  const rerun = () => {
    setRunning(true);
    window.setTimeout(() => { setRunning(false); toast('AI SEO 診断を更新しました（見本のデータです）', 'success'); }, 1400);
  };
  const apply = (p: Proposal) => {
    setApplied((s) => new Set(s).add(p.id));
    toast(`「${p.page}」の修正案を下書きに反映しました`, 'success');
  };

  return (
    <Box>
      <Button component={RouterLink} to={detailTo} size="small" startIcon={<ArrowLeft size={16} />} sx={{ mb: 2, ml: -1 }}>
        プロジェクト詳細
      </Button>
      <PageHeader
        eyebrow="⑦ 運用" icon={<SearchCheck size={15} />}
        title="AI SEO"
        description={`${project.siteName} が Google 検索と AI 検索（ChatGPT・Gemini・Perplexity など）で見つかり、引用されるように、AI が診断して直し方を提案します。`}
        actions={<>
          <AiBadge />
          <Button variant="contained" size="small" startIcon={<RefreshCw size={15} />} onClick={rerun} disabled={running}>
            {running ? '診断中…' : 'AI で再診断'}
          </Button>
        </>}
      />

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', lg: 'repeat(4, 1fr)' }, gap: 2, mb: 3 }}>
        <Surface>
          <Stack direction="row" spacing={2} alignItems="center">
            <ProgressRing value={score} size={64} label={`SEOスコア ${score}`}>
              <Typography sx={{ fontWeight: 740, fontSize: 18 }}>{score}</Typography>
            </ProgressRing>
            <Box>
              <Typography variant="subtitle2">SEO スコア</Typography>
              <Typography variant="caption">100 点満点・業種平均 64</Typography>
            </Box>
          </Stack>
        </Surface>
        <Kpi label="AI 検索での引用率" value="38%" sub="主要な質問 24 件のうち 9 件で引用" />
        <Kpi label="改善候補" value={`${proposals.length - applied.size} 件`} sub={`反映済み ${applied.size} 件`} />
        <Kpi label="構造化データ" value="4 / 9" sub="ページに設定済み" />
      </Box>

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: '1fr 1fr' }, gap: 3, mb: 3 }}>
        <Surface>
          <SectionTitle title="AI 検索での見え方" icon={<Bot size={16} />} sub={`「地域名＋${project.industry} おすすめ」などの質問で確認`} />
          <Stack spacing={1.5} sx={{ mt: 2 }}>
            {ENGINES.map((e) => (
              <Stack key={e.name} direction="row" spacing={1.5} alignItems="center" justifyContent="space-between">
                <Box sx={{ minWidth: 0 }}>
                  <Typography sx={{ fontWeight: 650, fontSize: 14 }}>{e.name}</Typography>
                  <Typography variant="caption">{e.note}</Typography>
                </Box>
                <StatusPill tone={ENGINE_STATE[e.state].tone}>{ENGINE_STATE[e.state].label}</StatusPill>
              </Stack>
            ))}
          </Stack>
        </Surface>
        <Surface>
          <SectionTitle title="AI 向けの案内ファイル" icon={<FileCode size={16} />} sub="llms.txt（AI にサイトの要点を伝えるファイル）" />
          <Typography variant="body2" sx={{ mt: 2, color: tokens.color.inkSoft }}>
            サイトマップと要件定義から、AI が読みやすい案内ファイルを作ります。公開時にサイトの直下へ置きます。
          </Typography>
          <Button variant="outlined" size="small" startIcon={<Sparkles size={15} />} sx={{ mt: 2 }} onClick={() => setLlmsOpen((v) => !v)}>
            {llmsOpen ? '閉じる' : 'AI で llms.txt を作る'}
          </Button>
          <Collapse in={llmsOpen}>
            <Box sx={{ mt: 2 }}><CodeBox label="llms.txt（案）" text={LLMS_TXT(project.siteName, project.industry)} tone="after" /></Box>
          </Collapse>
        </Surface>
      </Box>

      <Surface>
        <SectionTitle title="ページごとの改善提案" icon={<Sparkles size={16} />} sub="優先度の高い順。修正案を確認して下書きに反映できます" />
        <Stack spacing={1.5} sx={{ mt: 2 }}>
          {proposals.map((p) => {
            const done = applied.has(p.id);
            const isOpen = open === p.id;
            return (
              <Box key={p.id} sx={{ border: `1px solid ${tokens.color.outlineVariant}`, borderRadius: '16px', p: 2 }}>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ xs: 'flex-start', sm: 'center' }} justifyContent="space-between">
                  <Box sx={{ minWidth: 0 }}>
                    <Stack direction="row" spacing={1} alignItems="center" sx={{ flexWrap: 'wrap', rowGap: 0.5 }}>
                      <Typography sx={{ fontWeight: 700, fontSize: 15 }}>{p.page}</Typography>
                      <Typography variant="caption">{p.path}</Typography>
                      <StatusPill tone={SEVERITY[p.severity].tone} dot={false}>{SEVERITY[p.severity].label}</StatusPill>
                      <StatusPill tone="neutral" dot={false}>{p.kind}</StatusPill>
                      {done && <StatusPill tone="success" icon={<Check size={13} />} dot={false}>反映済み</StatusPill>}
                    </Stack>
                    <Typography variant="body2" sx={{ mt: 0.75, color: tokens.color.inkSoft }}>{p.issue}</Typography>
                  </Box>
                  <Button size="small" variant="text" onClick={() => setOpen(isOpen ? null : p.id)} sx={{ flexShrink: 0 }}>
                    {isOpen ? '閉じる' : 'AI の修正案を見る'}
                  </Button>
                </Stack>
                <Collapse in={isOpen}>
                  <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, gap: 1.5, mt: 2 }}>
                    <CodeBox label="いま" text={p.before} tone="before" />
                    <CodeBox label="AI の修正案" text={p.after} tone="after" />
                  </Box>
                  <Stack direction="row" spacing={1} justifyContent="flex-end" sx={{ mt: 1.5 }}>
                    <Button size="small" variant="contained" disabled={done} startIcon={<Check size={15} />} onClick={() => apply(p)}>
                      {done ? '反映済み' : '下書きに反映'}
                    </Button>
                  </Stack>
                </Collapse>
              </Box>
            );
          })}
        </Stack>
      </Surface>
    </Box>
  );
}
