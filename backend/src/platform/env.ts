// Shared tiny helpers (CR-M5): one required-env reader, one ISO formatter.
export const requireEnv = (k: string): string => { const v = process.env[k]; if (!v) throw new Error(`missing env ${k}`); return v; };
export const isoOf = (ms: number): string => new Date(ms).toISOString();
