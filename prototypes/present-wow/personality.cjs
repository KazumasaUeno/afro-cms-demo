'use strict';
/**
 * 案3 の性格（PROTOTYPE）。決まった列挙から 1 つ。brief（BRF）が personality を返せばそれを使い、無い・不正なら印象の語から決める（純粋関数）。
 * luxe は列挙に入れるが、パックは未作成（試作では natural で代用）。
 */
const PERSONAS = ['dynamic', 'storybook', 'natural', 'luxe'];

/** 語 → 性格（impressions は重み 2、audience・goal・summary は 1） */
const KEYWORDS = {
  storybook: ['あたたか', '温か', 'やさし', '優し', '親しみ', 'かわい', '可愛', 'ほっと', '楽し', '遊び', '子ども', '子供', 'こども', '保育', '幼稚園', '絵本', 'キッズ', 'ファミリー', '家族'],
  natural: ['自然', 'ナチュラル', 'さわやか', '爽やか', '清潔', '透明感', '健康', '安心', '信頼', '誠実', 'シンプル', 'オーガニック', '緑', '医療', '介護', '福祉'],
  luxe: ['高級', '上質', '洗練', 'エレガント', 'プレミアム', '格式', '品格', '本格', 'ラグジュアリー', 'ブランド', 'ホテル', 'ブライダル'],
  dynamic: ['元気', '活気', 'エネルギッシュ', '挑戦', 'スピード', '革新', 'スポーツ', '勢い', '大胆', '情熱', 'ワクワク', '最先端', 'IT', 'ベンチャー'],
};
/** 同点のときの順（迷ったら控えめな方へ） */
const TIE_ORDER = ['natural', 'storybook', 'luxe', 'dynamic'];

function scorePersonas(brief) {
  const score = Object.fromEntries(PERSONAS.map((p) => [p, 0]));
  const scan = (text, w) => {
    if (typeof text !== 'string') return;
    for (const p of PERSONAS) for (const k of KEYWORDS[p]) if (text.includes(k)) score[p] += w;
  };
  for (const i of Array.isArray(brief?.impressions) ? brief.impressions : []) scan(i, 2);
  scan(brief?.audience, 1);
  scan(brief?.goal, 1);
  scan(brief?.summary, 1);
  return score;
}

/** brief.personality（BRF が返す）を優先。無ければ語の点数。0 点なら natural */
function choosePersonality(brief) {
  if (brief && PERSONAS.includes(brief.personality)) return { persona: brief.personality, source: 'brief' };
  const score = scorePersonas(brief);
  const best = TIE_ORDER.reduce((a, b) => (score[b] > score[a] ? b : a));
  return { persona: score[best] > 0 ? best : 'natural', source: score[best] > 0 ? 'keywords' : 'default', score };
}

/** Stitch の案3 に足す 1 行（STC の bold の役割の後ろ） */
const MOOD_EN = {
  dynamic: 'Mood: energetic and dynamic. Huge type, strong color blocks, diagonal compositions.',
  storybook: 'Mood: warm, playful, hand-made picture-book feel. Rounded shapes, soft paper colors, friendly illustrations.',
  natural: 'Mood: fresh, airy and organic. Generous whitespace, soft greens and neutrals, gentle rounded shapes.',
  luxe: 'Mood: refined and high-end. Restrained palette, elegant serif headings, generous spacing, fine lines.',
};

module.exports = { PERSONAS, KEYWORDS, choosePersonality, scorePersonas, MOOD_EN };

if (require.main === module) {
  const ex = [
    { name: 'nursery recruitment', brief: { impressions: ['信頼', 'あたたかい'], audience: '保育士を目指す人', goal: '求人への応募を増やす' } },
    { name: 'clinic', brief: { impressions: ['清潔', '安心'], audience: '地域の患者', goal: '予約' } },
    { name: 'hotel', brief: { impressions: ['上質', '洗練'], audience: '旅行者', goal: '予約' } },
    { name: 'IT startup recruit', brief: { impressions: ['挑戦', 'スピード'], audience: 'エンジニア', goal: '応募' } },
    { name: 'brief says luxe', brief: { personality: 'luxe', impressions: ['元気'] } },
    { name: 'no keywords', brief: { impressions: ['わかりやすい'] } },
  ];
  for (const e of ex) console.log(e.name, JSON.stringify(choosePersonality(e.brief)));
}
