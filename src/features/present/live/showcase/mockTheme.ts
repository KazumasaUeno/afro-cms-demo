/**
 * 0.71.0 ④ の配色（ユーザー指示 2026-12-17: 提供モック afro_handoff の見た目と同等にする）。
 * モックの色は ④ の中だけで使う固定値（showcase 内の定数。アプリ全体のトークンは変えない）。
 */
export const M = {
  bg: '#F5F6F8',
  panel: '#FFFFFF',
  ink: '#192538',
  accent: '#8065B6',
  soft: '#F7F5FB',
  softBorder: '#E6DEF3',
  stage: '#EEF0F3',
  line: '#DDDDDD',
  btnBorder: '#D9DCE3',
  muted: '#64748B',
  focus: '#B49BEA',
  theater: '#10141E',
  theaterPanel: '#202735',
  theaterStage: '#252C39',
  theaterBorder: '#454058',
  theaterLabel: '#C5B5EB',
} as const;

/** ボタン・入力の共通（フォントは継承・角丸 8・focus-visible は 3px の輪郭） */
export const focusSx = {
  '& button:focus-visible, & input:focus-visible, & .MuiButtonBase-root:focus-visible': { outline: `3px solid ${M.focus}`, outlineOffset: '3px' },
} as const;

/** 「選んだものは accent で塗る」切り替えの並び（左右比較/スライダー/新デザイン、PC/スマホ） */
export const segSx = {
  gap: 0.75,
  '& .MuiToggleButtonGroup-grouped': { border: `1px solid ${M.btnBorder} !important`, borderRadius: '8px !important', margin: 0, minHeight: 36, px: 1.75, py: 1, fontWeight: 400, textTransform: 'none', color: M.ink, bgcolor: M.panel, fontFamily: 'inherit' },
  '& .MuiToggleButton-root.Mui-selected, & .MuiToggleButton-root.Mui-selected:hover': { bgcolor: M.accent, color: '#fff', borderColor: `${M.accent} !important` },
} as const;
