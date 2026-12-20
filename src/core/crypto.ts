import { AuthError } from './errors';

// ============================================================================
// Base64 / Base64URL helpers (Workers & Node compatible)
// ============================================================================

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlToBytes(b64url: string): Uint8Array {
  let b64 = b64url.replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4 !== 0) b64 += '=';
  return base64ToBytes(b64);
}

// ============================================================================
// Stateless AES-GCM Session Token Encryption (Web Crypto)
// ============================================================================

async function deriveAesGcmKey(secret: string): Promise<CryptoKey> {
  const raw = new TextEncoder().encode(secret);
  const digest = await crypto.subtle.digest('SHA-256', raw);
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function sealAesGcm(plaintext: string, secret: string): Promise<string> {
  const key = await deriveAesGcmKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new TextEncoder().encode(plaintext);
  const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data);
  const cipher = new Uint8Array(cipherBuf);
  const combined = new Uint8Array(iv.length + cipher.length);
  combined.set(iv, 0);
  combined.set(cipher, iv.length);
  return bytesToBase64Url(combined);
}

export async function openAesGcm(token: string, secret: string): Promise<string> {
  const combined = base64UrlToBytes(token);
  if (combined.length <= 12) {
    throw new AuthError('Invalid session token', 'unauthorized');
  }
  const iv = combined.subarray(0, 12);
  const cipher = combined.subarray(12);
  const key = await deriveAesGcmKey(secret);
  try {
    const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher);
    return new TextDecoder().decode(plainBuf);
  } catch (err) {
    throw new AuthError('Session token invalid or expired', 'unauthorized', err);
  }
}

// ============================================================================
// Pure-TS AES-128-ECB + PKCS7 for DkywCrypto (fin-serv.hunau.edu.cn)
// ============================================================================

// prettier-ignore
const AES_SBOX = new Uint8Array([
  0x63,0x7c,0x77,0x7b,0xf2,0x6b,0x6f,0xc5,0x30,0x01,0x67,0x2b,0xfe,0xd7,0xab,0x76,
  0xca,0x82,0xc9,0x7d,0xfa,0x59,0x47,0xf0,0xad,0xd4,0xa2,0xaf,0x9c,0xa4,0x72,0xc0,
  0xb7,0xfd,0x93,0x26,0x36,0x3f,0xf7,0xcc,0x34,0xa5,0xe5,0xf1,0x71,0xd8,0x31,0x15,
  0x04,0xc7,0x23,0xc3,0x18,0x96,0x05,0x9a,0x07,0x12,0x80,0xe2,0xeb,0x27,0xb2,0x75,
  0x09,0x83,0x2c,0x1a,0x1b,0x6e,0x5a,0xa0,0x52,0x3b,0xd6,0xb3,0x29,0xe3,0x2f,0x84,
  0x53,0xd1,0x00,0xed,0x20,0xfc,0xb1,0x5b,0x6a,0xcb,0xbe,0x39,0x4a,0x4c,0x58,0xcf,
  0xd0,0xef,0xaa,0xfb,0x43,0x4d,0x33,0x85,0x45,0xf9,0x02,0x7f,0x50,0x3c,0x9f,0xa8,
  0x51,0xa3,0x40,0x8f,0x92,0x9d,0x38,0xf5,0xbc,0xb6,0xda,0x21,0x10,0xff,0xf3,0xd2,
  0xcd,0x0c,0x13,0xec,0x5f,0x97,0x44,0x17,0xc4,0xa7,0x7e,0x3d,0x64,0x5d,0x19,0x73,
  0x60,0x81,0x4f,0xdc,0x22,0x2a,0x90,0x88,0x46,0xee,0xb8,0x14,0xde,0x5e,0x0b,0xdb,
  0xe0,0x32,0x3a,0x0a,0x49,0x06,0x24,0x5c,0xc2,0xd3,0xac,0x62,0x91,0x95,0xe4,0x79,
  0xe7,0xc8,0x37,0x6d,0x8d,0xd5,0x4e,0xa9,0x6c,0x56,0xf4,0xea,0x65,0x7a,0xae,0x08,
  0xba,0x78,0x25,0x2e,0x1c,0xa6,0xb4,0xc6,0xe8,0xdd,0x74,0x1f,0x4b,0xbd,0x8b,0x8a,
  0x70,0x3e,0xb5,0x66,0x48,0x03,0xf6,0x0e,0x61,0x35,0x57,0xb9,0x86,0xc1,0x1d,0x9e,
  0xe1,0xf8,0x98,0x11,0x69,0xd9,0x8e,0x94,0x9b,0x1e,0x87,0xe9,0xce,0x55,0x28,0xdf,
  0x8c,0xa1,0x89,0x0d,0xbf,0xe6,0x42,0x68,0x41,0x99,0x2d,0x0f,0xb0,0x54,0xbb,0x16,
]);

// prettier-ignore
const AES_INV_SBOX = new Uint8Array([
  0x52,0x09,0x6a,0xd5,0x30,0x36,0xa5,0x38,0xbf,0x40,0xa3,0x9e,0x81,0xf3,0xd7,0xfb,
  0x7c,0xe3,0x39,0x82,0x9b,0x2f,0xff,0x87,0x34,0x8e,0x43,0x44,0xc4,0xde,0xe9,0xcb,
  0x54,0x7b,0x94,0x32,0xa6,0xc2,0x23,0x3d,0xee,0x4c,0x95,0x0b,0x42,0xfa,0xc3,0x4e,
  0x08,0x2e,0xa1,0x66,0x28,0xd9,0x24,0xb2,0x76,0x5b,0xa2,0x49,0x6d,0x8b,0xd1,0x25,
  0x72,0xf8,0xf6,0x64,0x86,0x68,0x98,0x16,0xd4,0xa4,0x5c,0xcc,0x5d,0x65,0xb6,0x92,
  0x6c,0x70,0x48,0x50,0xfd,0xed,0xb9,0xda,0x5e,0x15,0x46,0x57,0xa7,0x8d,0x9d,0x84,
  0x90,0xd8,0xab,0x00,0x8c,0xbc,0xd3,0x0a,0xf7,0xe4,0x58,0x05,0xb8,0xb3,0x45,0x06,
  0xd0,0x2c,0x1e,0x8f,0xca,0x3f,0x0f,0x02,0xc1,0xaf,0xbd,0x03,0x01,0x13,0x8a,0x6b,
  0x3a,0x91,0x11,0x41,0x4f,0x67,0xdc,0xea,0x97,0xf2,0xcf,0xce,0xf0,0xb4,0xe6,0x73,
  0x96,0xac,0x74,0x22,0xe7,0xad,0x35,0x85,0xe2,0xf9,0x37,0xe8,0x1c,0x75,0xdf,0x6e,
  0x47,0xf1,0x1a,0x71,0x1d,0x29,0xc5,0x89,0x6f,0xb7,0x62,0x0e,0xaa,0x18,0xbe,0x1b,
  0xfc,0x56,0x3e,0x4b,0xc6,0xd2,0x79,0x20,0x9a,0xdb,0xc0,0xfe,0x78,0xcd,0x5a,0xf4,
  0x1f,0xdd,0xa8,0x33,0x88,0x07,0xc7,0x31,0xb1,0x12,0x10,0x59,0x27,0x80,0xec,0x5f,
  0x60,0x51,0x7f,0xa9,0x19,0xb5,0x4a,0x0d,0x2d,0xe5,0x7a,0x9f,0x93,0xc9,0x9c,0xef,
  0xa0,0xe0,0x3b,0x4d,0xae,0x2a,0xf5,0xb0,0xc8,0xeb,0xbb,0x3c,0x83,0x53,0x99,0x61,
  0x17,0x2b,0x04,0x7e,0xba,0x77,0xd6,0x26,0xe1,0x69,0x14,0x63,0x55,0x21,0x0c,0x7d,
]);

const RCON = new Uint8Array([0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36]);

function xtime(a: number): number {
  return ((a << 1) ^ (a & 0x80 ? 0x1b : 0)) & 0xff;
}

function gmul(a: number, b: number): number {
  let p = 0;
  for (let i = 0; i < 8; i++) {
    if (b & 1) p ^= a;
    const hi = a & 0x80;
    a = (a << 1) & 0xff;
    if (hi) a ^= 0x1b;
    b >>= 1;
  }
  return p;
}

function aes128ExpandKey(key: Uint8Array): Uint8Array {
  const rk = new Uint8Array(176);
  rk.set(key, 0);
  for (let i = 16, r = 0; i < 176; i += 4) {
    let t0 = rk[i - 4]!;
    let t1 = rk[i - 3]!;
    let t2 = rk[i - 2]!;
    let t3 = rk[i - 1]!;
    if (i % 16 === 0) {
      const tmp = t0;
      t0 = AES_SBOX[t1]! ^ RCON[r++]!;
      t1 = AES_SBOX[t2]!;
      t2 = AES_SBOX[t3]!;
      t3 = AES_SBOX[tmp]!;
    }
    rk[i] = rk[i - 16]! ^ t0;
    rk[i + 1] = rk[i - 15]! ^ t1;
    rk[i + 2] = rk[i - 14]! ^ t2;
    rk[i + 3] = rk[i - 13]! ^ t3;
  }
  return rk;
}

function aes128EncryptBlock(block: Uint8Array, rk: Uint8Array): Uint8Array {
  const s = new Uint8Array(block);
  for (let i = 0; i < 16; i++) s[i]! ^= rk[i]!;
  for (let round = 1; round <= 10; round++) {
    for (let i = 0; i < 16; i++) s[i] = AES_SBOX[s[i]!]!;
    // ShiftRows
    let t = s[1]!; s[1] = s[5]!; s[5] = s[9]!; s[9] = s[13]!; s[13] = t;
    t = s[2]!; s[2] = s[10]!; s[10] = t;
    t = s[6]!; s[6] = s[14]!; s[14] = t;
    t = s[15]!; s[15] = s[11]!; s[11] = s[7]!; s[7] = s[3]!; s[3] = t;
    // MixColumns
    if (round < 10) {
      for (let c = 0; c < 16; c += 4) {
        const a0 = s[c]!, a1 = s[c + 1]!, a2 = s[c + 2]!, a3 = s[c + 3]!;
        const x = a0 ^ a1 ^ a2 ^ a3;
        s[c] = a0 ^ x ^ xtime(a0 ^ a1);
        s[c + 1] = a1 ^ x ^ xtime(a1 ^ a2);
        s[c + 2] = a2 ^ x ^ xtime(a2 ^ a3);
        s[c + 3] = a3 ^ x ^ xtime(a3 ^ a0);
      }
    }
    const off = round * 16;
    for (let i = 0; i < 16; i++) s[i]! ^= rk[off + i]!;
  }
  return s;
}

function aes128DecryptBlock(block: Uint8Array, rk: Uint8Array): Uint8Array {
  const s = new Uint8Array(block);
  for (let i = 0; i < 16; i++) s[i]! ^= rk[160 + i]!;
  for (let round = 9; round >= 0; round--) {
    // InvShiftRows
    let t = s[13]!; s[13] = s[9]!; s[9] = s[5]!; s[5] = s[1]!; s[1] = t;
    t = s[2]!; s[2] = s[10]!; s[10] = t;
    t = s[6]!; s[6] = s[14]!; s[14] = t;
    t = s[3]!; s[3] = s[7]!; s[7] = s[11]!; s[11] = s[15]!; s[15] = t;
    for (let i = 0; i < 16; i++) s[i] = AES_INV_SBOX[s[i]!]!;
    const off = round * 16;
    for (let i = 0; i < 16; i++) s[i]! ^= rk[off + i]!;
    if (round > 0) {
      for (let c = 0; c < 16; c += 4) {
        const a0 = s[c]!, a1 = s[c + 1]!, a2 = s[c + 2]!, a3 = s[c + 3]!;
        s[c] = gmul(a0, 0x0e) ^ gmul(a1, 0x0b) ^ gmul(a2, 0x0d) ^ gmul(a3, 0x09);
        s[c + 1] = gmul(a0, 0x09) ^ gmul(a1, 0x0e) ^ gmul(a2, 0x0b) ^ gmul(a3, 0x0d);
        s[c + 2] = gmul(a0, 0x0d) ^ gmul(a1, 0x09) ^ gmul(a2, 0x0e) ^ gmul(a3, 0x0b);
        s[c + 3] = gmul(a0, 0x0b) ^ gmul(a1, 0x0d) ^ gmul(a2, 0x09) ^ gmul(a3, 0x0e);
      }
    }
  }
  return s;
}

function aes128EcbEncrypt(plain: Uint8Array, keyStr: string): Uint8Array {
  const rk = aes128ExpandKey(new TextEncoder().encode(keyStr));
  const padLen = 16 - (plain.length % 16);
  const padded = new Uint8Array(plain.length + padLen);
  padded.set(plain, 0);
  padded.fill(padLen, plain.length);
  const out = new Uint8Array(padded.length);
  for (let i = 0; i < padded.length; i += 16) {
    out.set(aes128EncryptBlock(padded.subarray(i, i + 16), rk), i);
  }
  return out;
}

function aes128EcbDecrypt(cipher: Uint8Array, keyStr: string): Uint8Array {
  if (cipher.length === 0 || cipher.length % 16 !== 0) {
    throw new Error('Invalid AES-ECB ciphertext length');
  }
  const rk = aes128ExpandKey(new TextEncoder().encode(keyStr));
  const out = new Uint8Array(cipher.length);
  for (let i = 0; i < cipher.length; i += 16) {
    out.set(aes128DecryptBlock(cipher.subarray(i, i + 16), rk), i);
  }
  const pad = out[out.length - 1]!;
  if (pad < 1 || pad > 16) {
    throw new Error('Invalid PKCS7 padding');
  }
  return out.subarray(0, out.length - pad);
}

export class DkywCrypto {
  private static readonly CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

  static genKey(length = 16): string {
    const bytes = crypto.getRandomValues(new Uint8Array(length));
    let key = '';
    for (let i = 0; i < length; i++) {
      key += DkywCrypto.CHARS[bytes[i]! % DkywCrypto.CHARS.length];
    }
    return key;
  }

  static handleKey(key: string, isEncrypt: boolean): string {
    if (isEncrypt) {
      const rotated = key.slice(10) + key.slice(0, 10);
      return rotated.split('').reverse().join('');
    }
    const reversed = key.split('').reverse().join('');
    return reversed.slice(6) + reversed.slice(0, 6);
  }

  static encryptPayload(data: unknown): string {
    const jsonStr = typeof data === 'string' ? data : JSON.stringify(data);
    const keyStr = DkywCrypto.genKey(16);
    const encrypted = aes128EcbEncrypt(new TextEncoder().encode(jsonStr), keyStr);
    const handledKey = DkywCrypto.handleKey(keyStr, true);
    return handledKey + bytesToBase64(encrypted);
  }

  static decryptPayload(datajson: string): unknown {
    if (datajson.length <= 16) return datajson;
    const keyPart = datajson.slice(0, 16);
    const cipherPart = datajson.slice(16);
    const realKey = DkywCrypto.handleKey(keyPart, false);
    const decryptedBytes = aes128EcbDecrypt(base64ToBytes(cipherPart), realKey);
    const decryptedStr = new TextDecoder().decode(decryptedBytes);
    try {
      return JSON.parse(decryptedStr);
    } catch {
      return decryptedStr;
    }
  }

  static decryptServerResponse(responseData: unknown): unknown {
    if (responseData === null || responseData === undefined) return null;

    if (typeof responseData === 'object' && !Array.isArray(responseData)) {
      const obj = responseData as Record<string, unknown>;
      if ('datajson' in obj && obj.datajson != null) {
        const decrypted = DkywCrypto.decryptPayload(String(obj.datajson));
        if (typeof decrypted === 'string') {
          try {
            return JSON.parse(decrypted);
          } catch {
            return decrypted;
          }
        }
        return decrypted;
      }
      return responseData;
    }

    if (typeof responseData === 'string') {
      let raw = responseData.trim();
      if (raw.startsWith('"') && raw.endsWith('"') && raw.length > 2) {
        try {
          const decoded = JSON.parse(raw);
          if (typeof decoded === 'string') {
            raw = decoded;
          } else if (typeof decoded === 'object' && decoded !== null) {
            return DkywCrypto.decryptServerResponse(decoded);
          }
        } catch {
          raw = raw.slice(1, -1);
        }
      }

      if (raw.includes('&quot;')) {
        raw = raw.replace(/&quot;/g, '"');
      }

      try {
        const parsed = JSON.parse(raw);
        if (typeof parsed === 'object' && parsed !== null) {
          return DkywCrypto.decryptServerResponse(parsed);
        }
      } catch {
        // fallback regex
      }

      const match = /datajson["']?\s*[:=]\s*["']?([A-Za-z0-9+/=]+)/.exec(raw);
      if (match?.[1]) {
        const decrypted = DkywCrypto.decryptPayload(match[1]);
        if (typeof decrypted === 'string') {
          try {
            return JSON.parse(decrypted);
          } catch {
            return decrypted;
          }
        }
        return decrypted;
      }
    }

    return responseData;
  }
}

// ============================================================================
// Pure-TS RSA PKCS#1 v1.5 Encryption (for CIMS login)
// ============================================================================

interface DerNode {
  tag: number;
  bytes: Uint8Array;
  children?: DerNode[];
}

function readDerNode(buf: Uint8Array, offset: number): { node: DerNode; next: number } {
  const tag = buf[offset]!;
  let len = buf[offset + 1]!;
  let pos = offset + 2;
  if (len & 0x80) {
    const numBytes = len & 0x7f;
    len = 0;
    for (let i = 0; i < numBytes; i++) {
      len = (len << 8) | buf[pos++]!;
    }
  }
  const bytes = buf.subarray(pos, pos + len);
  const node: DerNode = { tag, bytes };
  if (tag === 0x30) {
    const children: DerNode[] = [];
    let childPos = 0;
    while (childPos < bytes.length) {
      const res = readDerNode(bytes, childPos);
      children.push(res.node);
      childPos = res.next;
    }
    node.children = children;
  }
  return { node, next: pos + len };
}

function bytesToBigInt(bytes: Uint8Array): bigint {
  let res = 0n;
  for (let i = 0; i < bytes.length; i++) {
    res = (res << 8n) | BigInt(bytes[i]!);
  }
  return res;
}

function bigIntToBytes(n: bigint, length: number): Uint8Array {
  const out = new Uint8Array(length);
  let cur = n;
  for (let i = length - 1; i >= 0; i--) {
    out[i] = Number(cur & 0xffn);
    cur >>= 8n;
  }
  return out;
}

function modPow(base: bigint, exp: bigint, mod: bigint): bigint {
  let result = 1n;
  let b = base % mod;
  let e = exp;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % mod;
    e >>= 1n;
    b = (b * b) % mod;
  }
  return result;
}

function parseRsaPublicKeyPem(pem: string): { n: bigint; e: bigint; keyBytes: number } {
  const compact = pem.replace(/-----[^-]+-----|\s+/g, '');
  const der = base64ToBytes(compact);
  const root = readDerNode(der, 0).node;
  if (root.tag !== 0x30 || !root.children) {
    throw new Error('Invalid RSA DER');
  }
  // SPKI: SEQUENCE { SEQUENCE { OID, NULL }, BIT STRING { SEQUENCE { INTEGER n, INTEGER e } } }
  let rsaSeq: DerNode = root;
  if (root.children.length === 2 && root.children[1]!.tag === 0x03) {
    const bitStr = root.children[1]!.bytes;
    rsaSeq = readDerNode(bitStr.subarray(1), 0).node; // skip unused-bits byte
  }
  if (!rsaSeq.children || rsaSeq.children.length < 2) {
    throw new Error('Invalid RSA public key sequence');
  }
  const nBytes = rsaSeq.children[0]!.bytes;
  const eBytes = rsaSeq.children[1]!.bytes;
  const n = bytesToBigInt(nBytes);
  const e = bytesToBigInt(eBytes);
  const bitLen = n.toString(2).length;
  const keyBytes = Math.ceil(bitLen / 8);
  return { n, e, keyBytes };
}

export function encryptCimsPassword(
  publicKeyPem: string,
  encryptor: string,
  password: string,
  token: string,
): string {
  if (encryptor === 'NATIONAL') {
    throw new AuthError('服务端要求 SM2 加密，暂不支持，请使用官方登录页面', 'cims_sm2_unsupported');
  }
  if (encryptor !== 'INTERNATIONAL') {
    throw new AuthError('未知密码加密配置，已停止认证', 'cims_unknown_encryptor');
  }
  try {
    const { n, e, keyBytes } = parseRsaPublicKeyPem(publicKeyPem);
    const input = `${password}|${token}`;
    const bytes: number[] = [];
    for (let i = 0; i < input.length; i++) {
      const code = input.charCodeAt(i);
      if (code < 0x80) {
        bytes.push(code);
      } else if (code < 0x800) {
        bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
      } else {
        bytes.push(
          0xe0 | (code >> 12),
          0x80 | ((code >> 6) & 0x3f),
          0x80 | (code & 0x3f),
        );
      }
    }
    if (bytes.length > keyBytes - 11) {
      throw new Error('RSA plaintext too long');
    }
    // PKCS#1 v1.5 type 2 padding: 0x00 || 0x02 || PS (>=8 non-zero random) || 0x00 || M
    const psLen = keyBytes - bytes.length - 3;
    const em = new Uint8Array(keyBytes);
    em[0] = 0x00;
    em[1] = 0x02;
    for (let i = 0; i < psLen; i++) {
      let b = 0;
      while (b === 0) {
        b = crypto.getRandomValues(new Uint8Array(1))[0]!;
      }
      em[2 + i] = b;
    }
    em[2 + psLen] = 0x00;
    em.set(bytes, 3 + psLen);

    const m = bytesToBigInt(em);
    const c = modPow(m, e, n);
    return bytesToBase64(bigIntToBytes(c, keyBytes));
  } catch (err) {
    if (err instanceof AuthError) throw err;
    throw new AuthError('公钥格式无效，或密码与 token 超过 RSA 单块长度', 'cims_rsa_encrypt_failed', err);
  }
}

// ============================================================================
// Pure-TS MD5 (for RepairGateway stamp)
// ============================================================================

const MD5_K = new Uint32Array([
  0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee, 0xf57c0faf, 0x4787c62a, 0xa8304613, 0xfd469501,
  0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be, 0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821,
  0xf61e2562, 0xc040b340, 0x265e5a51, 0xe9b6c7aa, 0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
  0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed, 0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a,
  0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c, 0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70,
  0x289b7ec6, 0xeaa127fa, 0xd4ef3085, 0x04881d05, 0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
  0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039, 0x655b59c3, 0x8f0ccc92, 0xffeff47d, 0x85845dd1,
  0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1, 0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391,
]);

// prettier-ignore
const MD5_S = [
  7,12,17,22,7,12,17,22,7,12,17,22,7,12,17,22,
  5,9,14,20,5,9,14,20,5,9,14,20,5,9,14,20,
  4,11,16,23,4,11,16,23,4,11,16,23,4,11,16,23,
  6,10,15,21,6,10,15,21,6,10,15,21,6,10,15,21,
];

export function md5Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const padLen = ((bytes.length + 8) >> 6) * 64 + 64;
  const padded = new Uint8Array(padLen);
  padded.set(bytes, 0);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padLen - 8, bitLen >>> 0, true);
  view.setUint32(padLen - 4, Math.floor(bitLen / 0x100000000), true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  for (let offset = 0; offset < padLen; offset += 64) {
    let a = a0, b = b0, c = c0, d = d0;
    for (let i = 0; i < 64; i++) {
      let f = 0, g = 0;
      if (i < 16) {
        f = (b & c) | (~b & d);
        g = i;
      } else if (i < 32) {
        f = (d & b) | (~d & c);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        f = b ^ c ^ d;
        g = (3 * i + 5) % 16;
      } else {
        f = c ^ (b | ~d);
        g = (7 * i) % 16;
      }
      const m = view.getUint32(offset + g * 4, true);
      const sum = (a + f + MD5_K[i]! + m) >>> 0;
      a = d;
      d = c;
      c = b;
      const s = MD5_S[i]!;
      b = (b + ((sum << s) | (sum >>> (32 - s)))) >>> 0;
    }
    a0 = (a0 + a) >>> 0;
    b0 = (b0 + b) >>> 0;
    c0 = (c0 + c) >>> 0;
    d0 = (d0 + d) >>> 0;
  }

  return [a0, b0, c0, d0]
    .map((v) =>
      [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >> 24) & 0xff]
        .map((b) => b.toString(16).padStart(2, '0'))
        .join(''),
    )
    .join('');
}

/**
 * Computes the `X-SR-A` request signature header used by Relax/CMDB JSON-RPC
 * backends (`bxpt.hunau.edu.cn` and `ehall.hunau.edu.cn`).
 */
export function computeRelaxStamp(payload: unknown, timestamp: number): string {
  const rawStamp = `jsonrpc: ${JSON.stringify(payload)}`;
  return md5Hex(rawStamp) + timestamp.toString(16);
}

// ============================================================================
// Pure-TS AES-128-CFB-128 (for wengine-vpn / WebVPN URL codec)
// ============================================================================

export function aes128Cfb128Encrypt(plain: Uint8Array, key: Uint8Array, iv: Uint8Array): Uint8Array {
  const rk = aes128ExpandKey(key);
  const out = new Uint8Array(plain.length);
  let feedback: Uint8Array = new Uint8Array(iv.subarray(0, 16));
  for (let offset = 0; offset < plain.length; offset += 16) {
    const keystream = aes128EncryptBlock(feedback, rk);
    const blockEnd = Math.min(offset + 16, plain.length);
    const nextFeedback = new Uint8Array(16);
    for (let i = 0; i < 16; i++) {
      if (offset + i < blockEnd) {
        const c = (plain[offset + i]! ^ keystream[i]!) & 0xff;
        out[offset + i] = c;
        nextFeedback[i] = c;
      } else {
        nextFeedback[i] = 0;
      }
    }
    feedback = nextFeedback;
  }
  return out;
}

export function aes128Cfb128Decrypt(cipher: Uint8Array, key: Uint8Array, iv: Uint8Array): Uint8Array {
  const rk = aes128ExpandKey(key);
  const out = new Uint8Array(cipher.length);
  let feedback: Uint8Array = new Uint8Array(iv.subarray(0, 16));
  for (let offset = 0; offset < cipher.length; offset += 16) {
    const keystream = aes128EncryptBlock(feedback, rk);
    const blockEnd = Math.min(offset + 16, cipher.length);
    const nextFeedback = new Uint8Array(16);
    for (let i = 0; i < 16; i++) {
      if (offset + i < blockEnd) {
        const c = cipher[offset + i]!;
        out[offset + i] = (c ^ keystream[i]!) & 0xff;
        nextFeedback[i] = c;
      } else {
        nextFeedback[i] = 0;
      }
    }
    feedback = nextFeedback;
  }
  return out;
}
