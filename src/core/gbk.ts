/**
 * Decodes upstream bytes that may be UTF-8 or GBK/GB18030 (even when HTML
 * headers/meta claim UTF-8, e.g. Sunshine service).
 */
export function decodeGbkBytes(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes);
  } catch {
    return new TextDecoder('gb18030').decode(bytes);
  }
}

let gbkEncodeMap: Map<number, [number, number]> | null = null;

function getGbkEncodeMap(): Map<number, [number, number]> {
  if (gbkEncodeMap) return gbkEncodeMap;
  const map = new Map<number, [number, number]>();
  const decoder = new TextDecoder('gbk');
  const pair = new Uint8Array(2);
  for (let lead = 0x81; lead <= 0xfe; lead++) {
    pair[0] = lead;
    for (let trail = 0x40; trail <= 0xfe; trail++) {
      if (trail === 0x7f) continue;
      pair[1] = trail;
      const ch = decoder.decode(pair);
      if (ch.length === 1) {
        const code = ch.charCodeAt(0);
        if (code !== 0xfffd && !map.has(code)) {
          map.set(code, [lead, trail]);
        }
      }
    }
  }
  gbkEncodeMap = map;
  return map;
}

function isUnreservedFormByte(byte: number): boolean {
  return (
    (byte >= 0x30 && byte <= 0x39) || // 0-9
    (byte >= 0x41 && byte <= 0x5a) || // A-Z
    (byte >= 0x61 && byte <= 0x7a) || // a-z
    byte === 0x2d || // -
    byte === 0x2e || // .
    byte === 0x5f || // _
    byte === 0x7e // ~
  );
}

export function encodeGbkComponent(value: string): string {
  const map = getGbkEncodeMap();
  let out = '';
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code === 0x20) {
      out += '+';
    } else if (code < 0x80) {
      if (isUnreservedFormByte(code)) {
        out += value[i];
      } else {
        out += `%${code.toString(16).toUpperCase().padStart(2, '0')}`;
      }
    } else {
      const bytes = map.get(code);
      if (bytes) {
        out += `%${bytes[0].toString(16).toUpperCase().padStart(2, '0')}%${bytes[1].toString(16).toUpperCase().padStart(2, '0')}`;
      } else {
        out += '%3F'; // '?'
      }
    }
  }
  return out;
}

export function encodeGbkForm(fields: Record<string, string>): string {
  return Object.entries(fields)
    .map(([k, v]) => `${encodeGbkComponent(k)}=${encodeGbkComponent(v)}`)
    .join('&');
}
