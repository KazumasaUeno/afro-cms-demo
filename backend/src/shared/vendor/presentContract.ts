// @ts-nocheck
// VENDORED from afro-cms-demo functions/src/ai/shared/presentContract.ts (PRESENT_AFTER_CSP, sniffImageMime only) @ 8e94c35afafce90b32d36bd75419b03b43b4c61c (pure, no Firebase). Do not edit by hand: re-copy from the source commit.
export const PRESENT_IMAGE_MIMES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export type PresentImageMime = (typeof PRESENT_IMAGE_MIMES)[number];
export function sniffImageMime(b: Uint8Array): PresentImageMime | null {
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  return null;
}
export const PRESENT_AFTER_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; form-action 'none'";
