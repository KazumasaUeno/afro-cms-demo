---
id: principles
version: 0.1.0
scope: general
applies_to: [all-variants, resemble, middle, bold]
source: "AFRO compiled 2026-12-05"
token_estimate: 1200
---
# 基本原則（階層・余白・文字・色・画像・日本語組版）

## Hierarchy
- Do: Make one element per view the clear focal point (largest, highest contrast, top-left or center of first view). Why: the eye needs an entry point.
- Do: Use 3-4 visible levels only: heading / subheading / body / caption. Avoid: 6 sizes of near-equal weight.
- Do: Give exactly one primary action per view (filled button); secondary actions are outline or text links.
- Avoid: Two equally strong buttons side by side unless the choice itself is the task.

## Grid and spacing rhythm
- Do: Use an 8px spacing scale (8/16/24/32/48/64/96/128). Why: consistent rhythm reads as "designed".
- Do: Keep spacing inside a group smaller than spacing between groups; space above a heading > space below it.
- Do: Desktop 12-column grid, content max-width ~1120-1200px; text column max ~720px.
- Do: Section vertical padding 80-128px desktop, 48-72px mobile. Avoid: every section with identical padding and layout.
- Do: Align everything to a few strong vertical lines. Avoid: elements floating at arbitrary offsets.

## Type scale
- Do: UI / content pages: ratio 1.2-1.25. Editorial or bold hero: 1.333-1.5 with a large display size.
- Do: Hero heading 40-64px desktop (bold variant may go 72-120px), 28-36px mobile.
- Do: Body 16px (JP 15-16px), never below 12px for any visible text.
- Do: Use weight and size for emphasis. Avoid: gradient text, all-caps Japanese, underlines that are not links.
- Do: Use tabular numerals for prices, dates, counts.

## Contrast (WCAG 2.2 AA)
- Do: Body text >= 4.5:1, large text (24px / 18.66px bold) >= 3:1, buttons, icons, input borders >= 3:1.
- Do: Text on photos needs a scrim (dark overlay 40-60%) or a solid panel behind it. Avoid: white text on busy bright photos.
- Avoid: Light gray body text (#999 on white fails). Placeholder text is not a label.

## Whitespace
- Do: Treat whitespace as structure, not leftover. Generous margins signal quality; dense layouts signal utility.
- Avoid: Filling every gap with decoration, badges or dividers.

## Image cropping and treatment
- Do: Crop to the subject's face/eyes or action; follow the rule of thirds; keep consistent aspect ratios per section (e.g. all 4:3).
- Do: Apply one consistent treatment across photos (same tone, warmth, corner radius).
- Do: People photos should look toward the content or CTA, not off-page.
- Avoid: Mixing stock styles, stretched images, tiny images with large empty frames.

## Consistency
- Do: One corner-radius family (e.g. 4 / 8 / 16 / full) and one shadow family (max 3 levels, offset + blur).
- Do: One icon set, one stroke width. Same component = same look everywhere.
- Do: Palette = 1 brand color + 1 accent max + neutrals tinted toward the brand hue.

## Japanese typography
- Do: Body line-height 1.7-1.9, headings 1.3-1.5. Letter-spacing body 0.02-0.05em, headings 0-0.04em.
- Do: Line length 30-40 full-width characters for body; never full-width lines across a 1200px screen.
- Do: Left-align body text. Center only short headings (1-2 lines). Avoid: centered multi-line paragraphs.
- Do: Break headings at word/phrase boundaries (use <br> or wbr); avoid a lone particle (の・は・を・に) or 1-2 chars on the last line.
- Do: Use full-width punctuation (、。「」) in Japanese text; keep Latin/numbers half-width. Avoid: mixed ，．or half-width kana.
- Do: Pair one JP family with one Latin family. Gothic (Noto Sans JP, M PLUS 1p, Zen Kaku Gothic) for clarity; Mincho (Noto Serif JP, Shippori Mincho, Zen Old Mincho) for luxury/editorial; Rounded (Zen Maru Gothic, M PLUS Rounded 1c) for childcare/friendly.
- Do: Latin display or numbers may use a distinct face (e.g. a geometric sans or serif) for character.
- Avoid: More than 2 type families; bold weight on long JP paragraphs; italic Japanese.
