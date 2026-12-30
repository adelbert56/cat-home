// 悄悄話加密：ECDH P-256 換金鑰，HKDF 綁定房號、局數、回合與雙方，AES-GCM 加密。
// 頻道是公開的，所以只送密文；內容一律補到同樣長度，看長短猜不出是哪一句。
const ALGO = { name: 'ECDH', namedCurve: 'P-256' };
const PAD = 64;
const enc = new TextEncoder();
const toB64 = (bytes) => btoa(String.fromCharCode(...bytes));
const fromB64 = (text) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

export const isPub = (x) => typeof x === 'string' && /^[A-Za-z0-9+/]{87}=$/.test(x);
export const isBox = (x) => typeof x === 'string' && /^[A-Za-z0-9+/]{123}=$/.test(x);

/** 傳入上次存的 jwk 就沿用同一把。瀏覽器不支援時回傳 null，遊戲照玩，只是不能說悄悄話。 */
export async function makeCipher(saved) {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;
  const jwk = saved ?? await subtle.exportKey('jwk', (await subtle.generateKey(ALGO, true, ['deriveBits'])).privateKey);
  const secret = await subtle.importKey('jwk', jwk, ALGO, false, ['deriveBits']);
  const pub = toB64(Uint8Array.from([4, ...fromB64(jwk.x), ...fromB64(jwk.y)]));

  async function keyFor(other, context) {
    const theirs = await subtle.importKey('raw', fromB64(other), ALGO, false, []);
    const bits = await subtle.deriveBits({ name: 'ECDH', public: theirs }, secret, 256);
    const base = await subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
    return subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: enc.encode(`ladderdraw/whisper|${context}`) },
      base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  return {
    jwk,
    pub,
    async seal(other, context, value) {
      const text = JSON.stringify(value);
      if (text.length > PAD) throw new RangeError('whisper');
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = await subtle.encrypt({ name: 'AES-GCM', iv }, await keyFor(other, context), enc.encode(text.padEnd(PAD)));
      return toB64(Uint8Array.from([...iv, ...new Uint8Array(data)]));
    },
    // 不是給自己的就解不開，回傳 null。
    async open(other, context, box) {
      try {
        const raw = fromB64(box);
        const data = await subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12) }, await keyFor(other, context), raw.slice(12));
        return JSON.parse(new TextDecoder().decode(data));
      } catch { return null; }
    },
  };
}
