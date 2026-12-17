// 試作: 画像生成 → HTML 化（2026-12-16 会議）。本番コードは import しない・本番へ接続しない。
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

export const GEMINI_HOST = 'https://generativelanguage.googleapis.com/v1beta/models/';
export const JPY_PER_USD = 160;
export const CAP_JPY = 2400; // 12-17 ¥2,400（イラスト透明化 H 案1）← ¥2,300（イラスト切り出し F）← ユーザー承認 2026-12-16 ¥1,000 → 12-17 ¥1,200（新設 B2・B3）→ ¥1,400（本番 run 再現）→ ¥1,800（直した指示文 C）→ 12-17 ¥2,000（I2H-2.1.0 回帰 アイグラン）: 試作中の API 費用の上限

// 単価（USD / 100 万トークン）。画像モデルは保守的（高め）に置く。[UNKNOWN] 公式表の値の食い違いあり → 実費は Google Cloud の請求で確認
export const RATES = {
  'gemini-3-pro-image': { in: 2, outText: 12, outImage: 120 },
  'gemini-3.1-flash-image': { in: 0.5, outText: 3, outImage: 60 },
  'gemini-4-hydrogen': { in: 1.5, outText: 7.5, outImage: 0 }, // functions/src/present/cost.ts の実測値
};

export function costJpy(model, usage) {
  const r = RATES[model] ?? { in: 3, outText: 15, outImage: 120 };
  const input = usage?.promptTokenCount ?? 0;
  const out = (usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0);
  const imgOut = (usage?.candidatesTokensDetails ?? []).filter((d) => d.modality === 'IMAGE').reduce((s, d) => s + (d.tokenCount ?? 0), 0);
  const usd = (input * r.in + (out - imgOut) * r.outText + imgOut * r.outImage) / 1e6;
  return Math.ceil(usd * JPY_PER_USD * 10) / 10;
}

// ---- 費用の台帳（試作全体で ¥1,000 まで） ----
export async function ledger(dir) {
  const file = path.join(dir, 'ledger.json');
  const data = existsSync(file) ? JSON.parse(await readFile(file, 'utf8')) : { totalJpy: 0, calls: [] };
  return {
    data,
    // 送る前に最悪値で確認する（超えるなら送らない）
    assertRoom(worstJpy) {
      if (data.totalJpy + worstJpy > CAP_JPY) throw new Error(`費用上限 ¥${CAP_JPY} を超えるため送信しません（累計 ¥${data.totalJpy.toFixed(1)} + 最悪 ¥${worstJpy}）`);
    },
    async add(entry) {
      data.totalJpy = Math.round((data.totalJpy + entry.jpy) * 10) / 10;
      data.calls.push({ at: new Date().toISOString(), ...entry });
      await mkdir(dir, { recursive: true });
      await writeFile(file, JSON.stringify(data, null, 2));
    },
  };
}

// ---- Gemini 呼び出し（キーはヘッダーだけ。ログに出さない） ----
export async function gemini(model, body, { timeoutMs = 300_000 } = {}) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('GEMINI_API_KEY が環境変数にありません');
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  const started = Date.now();
  try {
    const res = await fetch(`${GEMINI_HOST}${model}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify(body),
      redirect: 'manual',
      signal: ctl.signal,
    });
    const json = await res.json().catch(() => null);
    const ms = Date.now() - started;
    if (!res.ok) {
      const msg = json?.error?.message ? String(json.error.message).slice(0, 300) : '';
      throw Object.assign(new Error(`Gemini ${model} HTTP ${res.status} ${msg}`), { ms, usage: json?.usageMetadata });
    }
    return { json, ms, usage: json?.usageMetadata ?? {} };
  } finally {
    clearTimeout(t);
  }
}

export function partsOf(json) {
  return json?.candidates?.[0]?.content?.parts ?? [];
}
export function finishOf(json) {
  return json?.candidates?.[0]?.finishReason ?? 'UNKNOWN';
}

export async function fileToInline(file) {
  const buf = await readFile(file);
  // 拡張子ではなく中身で判定する
  const mimeType = buf[0] === 0x89 ? 'image/png' : buf.toString('ascii', 8, 12) === 'WEBP' ? 'image/webp' : 'image/jpeg';
  return { inlineData: { mimeType, data: buf.toString('base64') } };
}

/** モデル出力から HTML を取り出す（functions/src/present/gemini.ts extractHtml と同じ考え方。コードは写さず小さく） */
export function extractHtml(text) {
  let t = String(text ?? '').trim();
  const fence = /```(?:html)?\s*\n([\s\S]*?)```/i.exec(t);
  if (fence) t = fence[1].trim();
  const start = t.search(/<!doctype html|<html[\s>]/i);
  if (start < 0) return null;
  t = t.slice(start);
  const end = t.toLowerCase().lastIndexOf('</html>');
  return end >= 0 ? t.slice(0, end + 7) : t;
}

/** PNG / JPEG の幅・高さ（ヘッダーだけ読む。依存を増やさない） */
export function imageSize(buf) {
  if (buf[0] === 0x89 && buf[1] === 0x50) return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i < buf.length) {
      if (buf[i] !== 0xff) { i++; continue; }
      const m = buf[i + 1];
      const len = buf.readUInt16BE(i + 2);
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { w: buf.readUInt16BE(i + 7), h: buf.readUInt16BE(i + 5) };
      i += 2 + len;
    }
  }
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    const chunk = buf.toString('ascii', 12, 16);
    if (chunk === 'VP8X') return { w: 1 + buf.readUIntLE(24, 3), h: 1 + buf.readUIntLE(27, 3) };
  }
  return null;
}

export const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
