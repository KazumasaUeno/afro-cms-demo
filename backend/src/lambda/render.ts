// Lambda entry: render (Chromium + sharp). zip + Chromium layer (arm64, 2048 MB). Handler: render.handler. Env: none required (no table, no bucket, no secret: bytes in / bytes out).
// Optional: RENDER_FONT_DIR (bundled fonts => the network allow-list becomes empty). The function role must have NO data permissions and NO network path to private ranges.
import { createLogger } from '../platform/redact.ts';
import { handleRender } from '../jobs/render/handler.ts';
import { createSharpProcessor } from '../jobs/render/images.ts';
import { createChromiumRenderer } from '../jobs/render/renderer.ts';

let renderer: ReturnType<typeof createChromiumRenderer> | undefined;
let images: ReturnType<typeof createSharpProcessor> | undefined;
export const handler = (ev: unknown) => {
  const log = createLogger((l) => console.log(l), { requestId: 'render', fn: 'render' });
  return handleRender(ev, {
    renderer: () => (renderer ??= createChromiumRenderer({ logger: { warn: (m, f) => log.warn(m, f) } })),
    images: () => (images ??= createSharpProcessor()),
    env: () => process.env,
    log: (code, f) => log.warn('render.failed', { code, ...f }),
  });
};
