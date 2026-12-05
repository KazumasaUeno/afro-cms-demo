/**
 * 0.61.0 評価の合成の題材 5 本（PLAN_0.61.0_ART_DIRECTION §11.3 段階 0）。
 * すべて架空。お客様の実データ（aigran を含む）・会社名・人名・URL・電話・色の hex は入れない（§13 #3: 確認が取れるまで合成だけ）。
 * site は PresentArtSite（task.ts presentArtSiteOf が組む形）。S5 は「今のサイトの情報が空」の経路（案1 の hero が split になる）を通す。
 */

const photos = (landscape, portrait = 0, square = 0) => ({ landscape, portrait, square });

export const BRIEFS = [
  {
    id: 'S1',
    label: '保育の求人（aigran 相当の合成）',
    brief: {
      summary: '保育園の保育士求人ページ。園の一日と先輩の声を伝え、見学と応募につなげる',
      goal: '求人への応募と見学の申し込みを増やす',
      audience: '保育士を目指す学生と転職を考える保育士',
      mustKeep: ['募集要項', '見学の申し込み', '園の一日'],
      impressions: ['信頼', 'あたたかい'],
      colorPolicy: 'keep',
      brandColor: null,
      imagery: 'photo',
      density: 'rich',
      device: 'mobile',
      sections: ['ファーストビュー', '園の一日', '先輩の声', '募集要項', 'よくある質問', '見学・応募'],
      directions: ['今の雰囲気のまま読みやすく', '写真を大きくして見学への導線を強く', '絵本のようにあたたかく大胆に'],
    },
    site: {
      fontKind: 'rounded',
      hasSiteColors: true,
      headings: ['保育士募集', '園の一日', '先輩保育士の声', '募集要項', 'よくある質問', '見学のお申し込み'],
      images: { logo: 1, photos: photos(5, 2, 1), illustrations: 3 },
    },
  },
  {
    id: 'S2',
    label: '医院（内科・患者向け）',
    brief: {
      summary: '地域の内科医院のサイト。診療時間と初診の流れを分かりやすく伝える',
      goal: '初診の予約を増やし、電話の問い合わせを減らす',
      audience: '近くに住む患者さんとそのご家族',
      mustKeep: ['診療時間', 'アクセス', '初診の流れ'],
      impressions: ['清潔', '安心'],
      colorPolicy: 'keep',
      brandColor: null,
      imagery: 'photo',
      density: 'glance',
      device: 'both',
      sections: ['ファーストビュー', '診療案内', '初診の流れ', '医師紹介', 'アクセス'],
      directions: ['今の色とレイアウトを保って整える', '診療時間を一目で分かる構成に', '明るく爽やかに大胆に変える'],
    },
    site: {
      fontKind: 'sans',
      hasSiteColors: true,
      headings: ['診療時間', '診療案内', '初診の方へ', '医師紹介', 'アクセス'],
      images: { logo: 1, photos: photos(3, 1, 0), illustrations: 0 },
    },
  },
  {
    id: 'S3',
    label: 'ホテル・旅館（上質）',
    brief: {
      summary: '温泉旅館の宿泊ページ。客室と料理と眺めで記念日の旅を想像させる',
      goal: '公式サイトからの宿泊予約を増やす',
      audience: '記念日の旅行を考える大人の夫婦',
      mustKeep: ['客室', '料理', '宿泊プラン'],
      impressions: ['上質', '洗練'],
      colorPolicy: 'keep',
      brandColor: null,
      imagery: 'photo',
      density: 'glance',
      device: 'both',
      sections: ['ファーストビュー', '客室', '料理', '温泉', '宿泊プラン', 'アクセス'],
      directions: ['今の落ち着きを保つ', '写真を主役にした構成', 'ラグジュアリーで大胆に'],
    },
    site: {
      fontKind: 'serif',
      hasSiteColors: true,
      headings: ['客室', 'お料理', '温泉', '宿泊プラン', 'アクセス'],
      images: { logo: 1, photos: photos(8, 2, 2), illustrations: 0 },
    },
  },
  {
    id: 'S4',
    label: '飲食・カフェ',
    brief: {
      summary: '町のカフェのサイト。ランチのメニューと店の雰囲気を伝える',
      goal: 'ランチの来店と予約を増やす',
      audience: '近くで働く人と週末に出かける家族',
      mustKeep: ['メニュー', '営業時間', '地図'],
      impressions: ['ナチュラル', 'あたたかい'],
      colorPolicy: 'change',
      brandColor: null,
      imagery: 'photo',
      density: 'glance',
      device: 'mobile',
      sections: ['ファーストビュー', 'ランチメニュー', 'お店について', '営業時間', 'アクセス'],
      directions: ['今のままメニューを見やすく', '料理の写真を大きく', '自然の素材感で大胆に'],
    },
    site: {
      fontKind: 'sans',
      hasSiteColors: false,
      headings: ['メニュー', 'お店について', '営業時間・アクセス'],
      images: { logo: 0, photos: photos(4, 0, 4), illustrations: 1 },
    },
  },
  {
    id: 'S5',
    label: 'IT BtoB（SaaS。今のサイトの情報なし）',
    brief: {
      summary: '法人向けクラウド勤怠管理の SaaS の紹介ページ。導入の手間の少なさを伝える',
      goal: '資料請求と無料トライアルの申し込みを増やす',
      audience: '中小企業の総務と情報システムの担当者',
      mustKeep: ['機能一覧', '料金プラン', '資料請求'],
      impressions: ['革新', 'スピード'],
      colorPolicy: 'change',
      brandColor: null,
      imagery: 'illustration',
      density: 'rich',
      device: 'pc',
      sections: ['ファーストビュー', '課題', '機能', '導入の流れ', '料金', '資料請求'],
      directions: ['今の構成を整理', '機能を比較しやすい構成に', '先進的で勢いのある見た目に'],
    },
    // 今のサイトの情報が空（siteStyle なし・見出し < 2）→ 案1 の hero は split（validateArtDirection の補正）
    site: { fontKind: null, hasSiteColors: false, headings: ['トップ'], images: null },
  },
];

/** 代表的な最大入力（AC-4: outline 6,000 字・見出し 10 件・brief の文字項目が上限付近） */
export function stressInput() {
  const long = (s, n) => s.repeat(Math.ceil(n / s.length)).slice(0, n);
  const brief = {
    summary: long('保育園の求人ページで園の一日と先輩の声を伝える。', 600),
    goal: long('応募を増やす。', 200),
    audience: long('保育士を目指す人。', 200),
    mustKeep: Array.from({ length: 12 }, (_, i) => long(`残す項目${'あいうえおかきくけこさし'[i]}`, 60)),
    impressions: ['信頼', 'あたたかい', '親しみ'],
    colorPolicy: 'keep',
    brandColor: null,
    imagery: 'photo',
    density: 'rich',
    device: 'both',
    sections: Array.from({ length: 12 }, (_, i) => long(`セクション${'あいうえおかきくけこさし'[i]}`, 40)),
    directions: [long('今のまま整える。', 200), long('写真を大きく。', 200), long('大胆に変える。', 200)],
  };
  const site = {
    fontKind: 'rounded',
    hasSiteColors: true,
    headings: Array.from({ length: 14 }, (_, i) => long(`見出し${i}の長い文字列`, 40)),
    images: { logo: 1, photos: photos(20, 20, 20), illustrations: 20 },
  };
  const outlineText = long('園の一日は朝の会から始まります。先輩の声と募集要項。', 6_000);
  return { brief, site, outlineText };
}
