// スケジュールの案（案 B・ルール）の純関数 proposeSchedule の単体テスト（docs/design/LIVE_SCHEDULE_AI_REQUIREMENTS.md §6.1・§15 AC-12〜17・§16・§22）。
// React・Firebase を import しない。実行: npm run test:unit
//
// 呼び出しの形（このテストが決める契約）:
//   proposeSchedule({ approvedAt?: ISO, today: 'YYYY-MM-DD', launchDate?: ISO, scheduleText?: string }) → ScheduleProposal
//     approvedAt   = requirements.approvedAt（サーバー時刻）。開始日 S = max(承認の翌日, today)
//     launchDate   = projects.launchDate（ISO）
//     scheduleText = 要件定義の回答 q-schedule（自由記述）
//   ScheduleProposal = { buildDue, deliveryDate, releaseDate, wbs?, basis: { releaseFrom, scheduleText? }, warnings: string[], origin: 'rule' }
// 標準値（NC-2）: 120 日／納品 R−7／制作の完了 R−30。規模の補正はしない（OQ-4）。
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { proposeSchedule } from '../../src/features/schedule/proposeSchedule.ts';
import { defaultWbs, shiftYmd, validateSchedule } from '../../src/data/schedule.ts';

const TODAY = '2026-11-30';
// 日本時間の正午（端末がどの TZ でも暦日がずれにくい時刻）
const at = (ymd) => `${ymd}T03:00:00.000Z`;
const YESTERDAY_APPROVAL = at('2026-11-29'); // S = 承認の翌日 = 今日
const S = TODAY;
const STANDARD_R = shiftYmd(S, 120); // 2027-03-30

const propose = (over = {}) => proposeSchedule({ approvedAt: YESTERDAY_APPROVAL, today: TODAY, ...over });
const valid = (p) => assert.deepEqual(validateSchedule({ buildDue: p.buildDue, deliveryDate: p.deliveryDate, releaseDate: p.releaseDate, note: '' }), {}, `validateSchedule に通る: ${JSON.stringify(p)}`);
const standard = (p) => {
  assert.equal(p.releaseDate, STANDARD_R, '標準期間 S+120');
  assert.equal(p.deliveryDate, shiftYmd(STANDARD_R, -7));
  assert.equal(p.buildDue, shiftYmd(STANDARD_R, -30));
  assert.equal(p.basis.releaseFrom, 'standard');
  valid(p);
};

test('共通: origin は rule、出力は validateSchedule に通り、wbs を返すなら既存 defaultWbs の値（承認の翌日から。wbsStartOf と同じ）', () => {
  for (const p of [propose(), propose({ launchDate: at('2027-03-31') }), propose({ scheduleText: '2027年3月末' }), propose({ launchDate: at('2026-12-05') })]) {
    assert.equal(p.origin, 'rule');
    assert.ok(Array.isArray(p.warnings));
    valid(p);
    if (p.wbs !== undefined) assert.deepEqual(p.wbs, defaultWbs(p, shiftYmd('2026-11-29', 1)));
  }
});

test('AC-12 launchDate あり（S より後）→ R＝launchDate、D＝R−7、B＝R−30、根拠は launchDate、warnings なし', () => {
  const p = propose({ launchDate: at('2027-03-31') });
  assert.equal(p.releaseDate, '2027-03-31');
  assert.equal(p.deliveryDate, '2027-03-24');
  assert.equal(p.buildDue, '2027-03-01');
  assert.equal(p.basis.releaseFrom, 'launchDate');
  assert.deepEqual(p.warnings, []);
  valid(p);
});

test('AC-12 S〜R が 30 日以上なら縮めない（B は S より前にならない）', () => {
  const r = shiftYmd(S, 60);
  const p = propose({ launchDate: at(r) });
  assert.equal(p.releaseDate, r);
  assert.equal(p.deliveryDate, shiftYmd(r, -7));
  assert.equal(p.buildDue, shiftYmd(r, -30));
  assert.ok(p.buildDue >= S);
  assert.deepEqual(p.warnings, []);
});

test('AC-13 launchDate なし・q-schedule「2027年3月末」→ R＝2027-03-31、根拠は q-schedule と原文', () => {
  const p = propose({ scheduleText: '2027年3月末' });
  assert.equal(p.releaseDate, '2027-03-31');
  assert.equal(p.deliveryDate, '2027-03-24');
  assert.equal(p.buildDue, '2027-03-01');
  assert.equal(p.basis.releaseFrom, 'q-schedule');
  assert.equal(p.basis.scheduleText, '2027年3月末');
  valid(p);
});

test('AC-13「3月中旬」→ 今日以降で最も近い 3/20 ／「年度末」→ 次の 3/31', () => {
  const mid = propose({ scheduleText: '3月中旬' });
  assert.equal(mid.releaseDate, '2027-03-20');
  assert.equal(mid.basis.releaseFrom, 'q-schedule');
  const fy = propose({ scheduleText: '年度末' });
  assert.equal(fy.releaseDate, '2027-03-31');
  assert.equal(fy.basis.releaseFrom, 'q-schedule');
});

test('AC-13「春頃」「未定」「決算前」「なるべく早く」・空 → 標準（S＋120）。空でなければ原文を根拠に出す', () => {
  for (const text of ['春頃', '未定', '決算前', 'なるべく早く']) {
    const p = propose({ scheduleText: text });
    standard(p);
    assert.equal(p.basis.scheduleText, text, `${text} の原文を根拠に出す`);
  }
  for (const text of ['', '   ', undefined]) {
    const p = propose({ scheduleText: text });
    standard(p);
    assert.ok(!p.basis.scheduleText, '空なら原文を出さない');
  }
});

test('AC-13 §6.1 の表: 日付の書き方 3 種・上旬/中旬/下旬/中/頃・年なし・暦に無い日・2099 年超', () => {
  const cases = [
    ['2027年3月31日', '2027-03-31'],
    ['2027/3/31', '2027-03-31'],
    ['2027-03-31', '2027-03-31'],
    ['2027年3月中', '2027-03-31'],
    ['2027年3月下旬', '2027-03-31'],
    ['2027年3月中旬', '2027-03-20'],
    ['2027年3月上旬', '2027-03-10'],
    ['2027年3月', '2027-03-31'],
    ['2027年3月頃', '2027-03-31'],
    ['2027年2月末', '2027-02-28'],
    ['3月末', '2027-03-31'],
    ['10月末', '2027-10-31'], // 年なしで今日より前の月 → 翌年のその月（§16）
  ];
  for (const [text, want] of cases) {
    const p = propose({ scheduleText: text });
    assert.equal(p.releaseDate, want, text);
    assert.equal(p.basis.releaseFrom, 'q-schedule', text);
    valid(p);
  }
  for (const text of ['2027年2月30日', '2100年1月', '2027年13月']) {
    const p = propose({ scheduleText: text });
    standard(p);
  }
});

test('AC-13 年の無い「M月D日」は表に無い（その他）→ 月末にせず標準。暦に無い「2月30日」も標準。年付きの日は今どおりその日', () => {
  for (const text of ['10月1日公開', '3月15日', '2月30日', '3月10日頃', '12月 5 日']) {
    const p = propose({ scheduleText: text });
    standard(p);
    assert.equal(p.basis.scheduleText, text.trim(), `原文は根拠に出す: ${text}`);
  }
  // 解釈できない表現が混ざれば全体を解釈しない（既存の規則: 暦に無い日と同じ）
  standard(propose({ scheduleText: '2027年3月末か4月10日' }));
  assert.equal(propose({ scheduleText: '2027年10月1日' }).releaseDate, '2027-10-01');
  assert.equal(propose({ scheduleText: '2027/3/15' }).releaseDate, '2027-03-15');
});

test('AC-13 複数の候補「2027年3月か4月」→ 最も遅い日付（4 月末）＋ warnings', () => {
  const p = propose({ scheduleText: '2027年3月か4月' });
  assert.equal(p.releaseDate, '2027-04-30');
  assert.equal(p.basis.releaseFrom, 'q-schedule');
  assert.equal(p.warnings.length, 1);
  assert.match(p.warnings[0], /複数/);
});

test('AC-13 q-schedule の日付が S 以前なら使わず標準', () => {
  standard(propose({ scheduleText: '2026年10月末' }));
  standard(propose({ scheduleText: '2026-11-30' }));
});

test('AC-14 launchDate と q-schedule が 15 日以上違う → launchDate を使い warnings が 1 件', () => {
  const p = propose({ launchDate: at('2027-03-31'), scheduleText: '2027年2月末' });
  assert.equal(p.releaseDate, '2027-03-31');
  assert.equal(p.basis.releaseFrom, 'launchDate');
  assert.equal(p.warnings.length, 1);
  assert.match(p.warnings[0], /希望時期/);
  valid(p);
});

test('AC-14 境界: ちょうど 15 日違う → warnings 1 件／14 日 → 0 件（どちらも launchDate）', () => {
  const w15 = propose({ launchDate: at('2027-03-31'), scheduleText: '2027年3月16日' });
  assert.equal(w15.releaseDate, '2027-03-31');
  assert.equal(w15.basis.releaseFrom, 'launchDate');
  assert.equal(w15.warnings.length, 1);
  const w14 = propose({ launchDate: at('2027-03-31'), scheduleText: '2027年3月17日' });
  assert.equal(w14.releaseDate, '2027-03-31');
  assert.equal(w14.basis.releaseFrom, 'launchDate');
  assert.deepEqual(w14.warnings, []);
  const later = propose({ launchDate: at('2027-03-31'), scheduleText: '2027年4月30日' });
  assert.equal(later.releaseDate, '2027-03-31', 'q-schedule が後でも launchDate を優先');
  assert.equal(later.warnings.length, 1);
});

test('AC-15 短納期（launchDate＝今日＋5 日）→ 縮めた案で validateSchedule に通り、S より前の日付が無く、warnings に短い旨と日数', () => {
  const r = shiftYmd(S, 5);
  const p = propose({ launchDate: at(r) });
  assert.equal(p.releaseDate, r);
  assert.equal(p.basis.releaseFrom, 'launchDate');
  assert.ok(p.buildDue >= S && p.deliveryDate >= S, `S より前にならない: ${JSON.stringify(p)}`);
  assert.ok(p.buildDue <= p.deliveryDate && p.deliveryDate <= p.releaseDate);
  valid(p);
  assert.equal(p.warnings.length, 1);
  assert.match(p.warnings[0], /短い/);
  assert.ok(p.warnings[0].includes('115'), `標準（120 日）より 115 日短い: ${p.warnings[0]}`);
});

test('AC-15 短納期の境界: S〜R が 29 日は縮めて warnings、30 日は縮めない（B＝S）', () => {
  const r29 = shiftYmd(S, 29);
  const p29 = propose({ launchDate: at(r29) });
  assert.equal(p29.releaseDate, r29);
  assert.ok(p29.buildDue >= S);
  valid(p29);
  assert.equal(p29.warnings.length, 1);
  assert.match(p29.warnings[0], /短い/);
  const r30 = shiftYmd(S, 30);
  const p30 = propose({ launchDate: at(r30) });
  assert.equal(p30.buildDue, S);
  assert.equal(p30.deliveryDate, shiftYmd(r30, -7));
  assert.deepEqual(p30.warnings, []);
});

test('AC-15 短納期は q-schedule から決まったときも縮める（2026年12月中旬 → 12/20）', () => {
  const p = propose({ scheduleText: '2026年12月中旬' });
  assert.equal(p.releaseDate, '2026-12-20');
  assert.equal(p.basis.releaseFrom, 'q-schedule');
  assert.ok(p.buildDue >= S && p.deliveryDate >= S);
  valid(p);
  assert.ok(p.warnings.some((w) => /短い/.test(w)));
});

test('AC-15 過去の launchDate・今日の launchDate（R が S 以前）→ 標準期間へ落とし warnings', () => {
  for (const ymd of ['2026-10-01', TODAY]) {
    const p = propose({ launchDate: at(ymd) });
    standard(p);
    assert.ok(p.warnings.length >= 1, `${ymd}: warnings`);
  }
});

test('AC-16 同じ入力・同じ今日なら同じ案（決定的）。端末の時計に依存しない', () => {
  const input = { approvedAt: YESTERDAY_APPROVAL, today: TODAY, launchDate: at('2027-03-31'), scheduleText: '2027年2月末' };
  const a = proposeSchedule({ ...input });
  const b = proposeSchedule({ ...input });
  assert.deepEqual(a, b);
  const c = proposeSchedule({ approvedAt: YESTERDAY_APPROVAL, today: TODAY, scheduleText: '3月中旬' });
  mock.timers.enable({ apis: ['Date'], now: new Date('2031-06-15T03:00:00.000Z') });
  try {
    assert.deepEqual(proposeSchedule({ ...input }), a, '時計を 2031 年にしても today の値で決まる');
    assert.deepEqual(proposeSchedule({ approvedAt: YESTERDAY_APPROVAL, today: TODAY, scheduleText: '3月中旬' }), c, '年なしの解釈も today 基準');
    assert.deepEqual(proposeSchedule({ approvedAt: YESTERDAY_APPROVAL, today: TODAY }).releaseDate, STANDARD_R);
  } finally {
    mock.timers.reset();
  }
});

test('AC-16 開始日 S＝max(承認の翌日, 今日): 承認が今日 → S＝明日／昨日 → 今日／1 年前 → 今日', () => {
  const r = (approvedAt) => proposeSchedule({ approvedAt, today: TODAY }).releaseDate;
  assert.equal(r(at(TODAY)), shiftYmd(shiftYmd(TODAY, 1), 120), '承認が今日');
  assert.equal(r(at('2026-11-29')), shiftYmd(TODAY, 120), '承認が昨日');
  assert.equal(r(at('2025-11-30')), shiftYmd(TODAY, 120), '承認が 1 年前');
});

test('AC-16 承認が 1 年前でも wbs を返すなら開始は既存どおり承認の翌日（C-04: wbsStartOf を変えない）', () => {
  const p = proposeSchedule({ approvedAt: at('2025-11-30'), today: TODAY });
  valid(p);
  if (p.wbs !== undefined) assert.deepEqual(p.wbs, defaultWbs(p, '2025-12-01'));
});

test('AC-17 q-schedule に URL・電話番号・長文（1,000 字）→ 根拠表示は 100 字以内に切れ、warnings にも長文が載らない', () => {
  const long = `https://example.com/schedule?id=abc 03-1234-5678 ${'あ'.repeat(1000)}`;
  const p = propose({ scheduleText: long });
  standard(p);
  const shown = p.basis.scheduleText;
  assert.equal(typeof shown, 'string');
  assert.ok([...shown].length <= 100, `100 字以内: ${[...shown].length}`);
  assert.ok(long.startsWith(shown.replace(/…$/, '')), '先頭から切る');
  for (const w of p.warnings) assert.ok(!w.includes(long.slice(0, 101)), 'warnings に 100 字を超える原文を入れない');
});

test('AC-17 launchDate と違う長文の希望時期でも warnings の原文は 100 字以内', () => {
  const long = `2027年1月末 ${'い'.repeat(1000)}`;
  const p = propose({ launchDate: at('2027-03-31'), scheduleText: long });
  assert.equal(p.basis.releaseFrom, 'launchDate');
  assert.equal(p.warnings.length, 1);
  assert.ok(!p.warnings[0].includes('い'.repeat(101)));
  if (p.basis.scheduleText !== undefined) assert.ok([...p.basis.scheduleText].length <= 100);
});

test('OQ-4 規模の補正をしない: 機能・コンテンツの記述を渡しても日付は変わらない', () => {
  const base = propose();
  const heavy = propose({ featureText: '予約・EC・決済・会員・多言語・ブログ', contentText: Array.from({ length: 20 }, (_, i) => `ページ${i}`).join('、') });
  assert.equal(heavy.releaseDate, base.releaseDate);
  assert.equal(heavy.deliveryDate, base.deliveryDate);
  assert.equal(heavy.buildDue, base.buildDue);
});
