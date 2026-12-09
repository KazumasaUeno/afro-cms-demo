/**
 * Storage の出口の安全弁（firebase を import しない純関数）。
 * Functions エミュレータ（FUNCTIONS_EMULATOR === 'true'）で動いているのに Storage エミュレータ（STORAGE_EMULATOR_HOST）が無いと、
 * Admin SDK はこのPCの ADC で本物の storage.googleapis.com へ出る（2026-12-09 QA: DryRun の配信が実際に本物へ出た）。出る前に止める。
 * 本番（FUNCTIONS_EMULATOR が 'true' でない）では何もしない。
 */
export function assertStorageSafe(env: Record<string, string | undefined> = process.env): void {
  if (env.FUNCTIONS_EMULATOR === 'true' && !env.STORAGE_EMULATOR_HOST) {
    throw new Error('storage access blocked: functions emulator is running without the storage emulator (STORAGE_EMULATOR_HOST is unset). start emulators with storage (npm run emulators)');
  }
}
