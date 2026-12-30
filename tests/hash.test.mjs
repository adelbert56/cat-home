import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { sha256, toHex, canonical } from '../js/hash.js';

test('SHA-256 與 Node 內建結果一致（長度 0 到 300）', () => {
  assert.equal(toHex(sha256(new TextEncoder().encode('abc'))), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  for (let n = 0; n <= 300; n += 1) {
    const b = randomBytes(n);
    assert.equal(toHex(sha256(b)), createHash('sha256').update(b).digest('hex'));
  }
});

test('常數離進位邊界夠遠，不同瀏覽器的開根號誤差不影響結果', () => {
  const primes = [];
  for (let n = 2; primes.length < 64; n += 1) if (primes.every((p) => n % p)) primes.push(n);
  const safe = (x) => { const f = (x * 2 ** 32) % 1; assert.ok(f > 1e-4 && f < 1 - 1e-4); };
  primes.forEach((p, i) => { safe(Math.cbrt(p)); if (i < 8) safe(Math.sqrt(p)); });
});

test('物件鍵順序不影響雜湊輸入', () => {
  assert.equal(canonical({ b: 1, a: [2, { d: 3, c: null }] }), canonical({ a: [2, { c: undefined, d: 3 }], b: 1 }));
});
