// Amazon Cognito の SRP-6a クライアント計算（node:crypto + BigInt のみ。新規依存なし）。RFC 5054 3072 ビット群 / g=2 / SHA-256。
import { createHash, createHmac, randomBytes } from 'node:crypto';

export const N_HEX = [
  'FFFFFFFFFFFFFFFFC90FDAA22168C234C4C6628B80DC1CD1', '29024E088A67CC74020BBEA63B139B22514A08798E3404DD', 'EF9519B3CD3A431B302B0A6DF25F14374FE1356D6D51C245',
  'E485B576625E7EC6F44C42E9A637ED6B0BFF5CB6F406B7ED', 'EE386BFB5A899FA5AE9F24117C4B1FE649286651ECE45B3D', 'C2007CB8A163BF0598DA48361C55D39A69163FA8FD24CF5F',
  '83655D23DCA3AD961C62F356208552BB9ED529077096966D', '670C354E4ABC9804F1746C08CA18217C32905E462E36CE3B', 'E39E772C180E86039B2783A2EC07A28FB5C55DF06F4C52C9',
  'DE2BCBF6955817183995497CEA956AE515D2261898FA0510', '15728E5A8AAAC42DAD33170D04507A33A85521ABDF1CBA64', 'ECFB850458DBEF0A8AEA71575D060C7DB3970F85A6E1E4C7',
  'ABF5AE8CDB0933D71E8C94E04A25619DCEE3D2261AD2EE6B', 'F12FFA06D98A0864D87602733EC86A64521F2B18177B200C', 'BBE117577A615D6C770988C0BAD946E208E24FA074E5AB31',
  '43DB5BFCE0FD108E4B82D120A93AD2CAFFFFFFFFFFFFFFFF',
].join('');
export const N = BigInt('0x' + N_HEX);
export const G = 2n;

export const modPow = (b, e, m) => { let r = 1n; b %= m; while (e > 0n) { if (e & 1n) r = (r * b) % m; b = (b * b) % m; e >>= 1n; } return r; };
const sha = (buf) => createHash('sha256').update(buf).digest('hex');
const hexHash = (hex) => sha(Buffer.from(hex.length % 2 ? '0' + hex : hex, 'hex'));
// 正しい padHex: 奇数桁なら先頭 0。先頭バイトの最上位ビットが立つなら '00'
export function pad(n) { let h = (typeof n === 'bigint' ? n : BigInt('0x' + n)).toString(16); if (h.length % 2) h = '0' + h; if (/^[89a-fA-F]/.test(h)) h = '00' + h; return h; }
const K = BigInt('0x' + hexHash(pad(N) + pad(G)));

export function millerRabin(n, rounds = 8) {
  if (n < 4n) return n === 2n || n === 3n;
  if (n % 2n === 0n) return false;
  let d = n - 1n, s = 0; while (d % 2n === 0n) { d /= 2n; s++; }
  const bases = [2n, 3n, 5n, 7n, 11n, 13n, 17n, 19n].slice(0, rounds);
  outer: for (const a of bases) { let x = modPow(a, d, n); if (x === 1n || x === n - 1n) continue; for (let i = 0; i < s - 1; i++) { x = (x * x) % n; if (x === n - 1n) continue outer; } return false; }
  return true;
}

export function srpStart() {
  const a = BigInt('0x' + randomBytes(128).toString('hex'));
  const A = modPow(G, a, N);
  return { a, A, srpA: A.toString(16) };
}

const tsNow = () => {
  const d = new Date();
  const D = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const p = (x) => String(x).padStart(2, '0');
  return `${D[d.getUTCDay()]} ${M[d.getUTCMonth()]} ${d.getUTCDate()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} UTC ${d.getUTCFullYear()}`;
};

/** PASSWORD_VERIFIER への応答パラメータを作る。params = ChallengeParameters（SRP_B, SALT, SECRET_BLOCK, USER_ID_FOR_SRP）。 */
export function srpResponse({ a, A }, poolId, password, params) {
  const poolName = poolId.split('_')[1];
  const userId = params.USER_ID_FOR_SRP;
  const B = BigInt('0x' + params.SRP_B);
  if (B % N === 0n) throw new Error('SRP_B invalid');
  const u = BigInt('0x' + hexHash(pad(A) + pad(B)));
  const up = sha(Buffer.from(poolName + userId + ':' + password, 'utf8'));
  const x = BigInt('0x' + hexHash(pad(params.SALT) + up));
  const gx = modPow(G, x, N);
  const base = (((B - K * gx) % N) + N) % N;
  const S = modPow(base, a + u * x, N);
  // HKDF-SHA256（info = "Caldera Derived Key" + 0x01、先頭 16 バイト）
  const prk = createHmac('sha256', Buffer.from(pad(u), 'hex')).update(Buffer.from(pad(S), 'hex')).digest();
  const hkdf = createHmac('sha256', prk).update(Buffer.concat([Buffer.from('Caldera Derived Key', 'utf8'), Buffer.from([1])])).digest().subarray(0, 16);
  const ts = tsNow();
  const sig = createHmac('sha256', hkdf).update(Buffer.concat([Buffer.from(poolName, 'utf8'), Buffer.from(userId, 'utf8'), Buffer.from(params.SECRET_BLOCK, 'base64'), Buffer.from(ts, 'utf8')])).digest('base64');
  return { USERNAME: userId, PASSWORD_CLAIM_SECRET_BLOCK: params.SECRET_BLOCK, TIMESTAMP: ts, PASSWORD_CLAIM_SIGNATURE: sig };
}
