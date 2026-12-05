---
id: antipatterns
version: 0.1.0
scope: general
applies_to: [all-variants]
source: "AFRO compiled 2026-12-05"
token_estimate: 800
---
# 避けること（AI が作りがちな没個性の見た目）

## Visual cliches
- Avoid: Purple-to-blue or rainbow gradients on hero, buttons and text. Use flat color or a photo.
- Avoid: Gradient text, glassmorphism/blur cards, glowing shadows as decoration.
- Avoid: Centering everything. Left-align body and lists; center only short headings or a final CTA band.
- Avoid: Three identical feature cards (icon + title + text) as the default section. Use a list, table, photo-led row or numbered flow when content fits.
- Avoid: Every card with the same 1px gray border and rounded-lg; nested cards inside cards.
- Avoid: Emoji or generic stock icons as section icons; mixed icon styles.
- Avoid: Small uppercase "eyebrow" labels above every heading; 01/02/03 numbers when order is meaningless.
- Avoid: Identical fade-in animation on every section; parallax and scroll effects that hide content.

## Fake or empty content
- Avoid: Invented numbers ("98% satisfaction", "10,000+ users", "No.1"), fake reviews, fake client logos. Use clearly marked placeholders like "[実績数]".
- Avoid: Lorem ipsum or meaningless Japanese filler. Use realistic, specific copy derived from the brief, or a placeholder in brackets.
- Avoid: Generic slogans ("未来を創造する", "あなたの笑顔のために") as the hero claim; state the concrete offer.

## Action and readability
- Avoid: Many CTAs with different labels and colors in one view; "詳しくはこちら" everywhere.
- Avoid: Low-contrast text on photos (white on bright sky, gray on beige). Add a scrim or solid panel.
- Avoid: Light gray small body text, text below 12px, long centered Japanese paragraphs.
- Avoid: Hiding key facts (price, salary, hours, access) behind tabs, sliders or images of text.
- Avoid: Hero carousels; full-screen hero that pushes the only CTA below the fold on mobile.

## Test
- Ask: Could this page be swapped with a competitor's by changing the logo? If yes, add one signature element from the subject's world (its materials, tools, place, people).
