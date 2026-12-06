import { describe, expect, it } from 'vitest';
import { CampusCookie, CampusCookieJar } from '../src/core/cookie-jar';
import { DkywCrypto, md5Hex, openAesGcm, sealAesGcm } from '../src/core/crypto';
import { decodeGbkBytes, encodeGbkForm } from '../src/core/gbk';

describe('Core utilities', () => {
  it('CampusCookieJar matches host-only vs domain cookies and path prefix', () => {
    const jar = new CampusCookieJar();
    const u = new URL('https://sso.hunau.edu.cn/cas/login');
    jar.absorbSetCookieHeaders(
      [
        'SESSION=abc123; Path=/cas; HttpOnly; Secure',
        'PORTAL=xyz; Domain=hunau.edu.cn; Path=/',
      ],
      u,
    );

    expect(jar.cookieHeaderFor(new URL('https://sso.hunau.edu.cn/cas/login'))).toBe(
      'SESSION=abc123; PORTAL=xyz',
    );
    expect(jar.cookieHeaderFor(new URL('https://portal.hunau.edu.cn/index'))).toBe('PORTAL=xyz');
    expect(jar.cookieHeaderFor(new URL('http://sso.hunau.edu.cn/cas/login'))).toBe('PORTAL=xyz');

    const roundtrip = CampusCookieJar.fromJSON(jar.toJSON());
    expect(roundtrip.getCookieValue('SESSION', 'sso.hunau.edu.cn')).toBe('abc123');
  });

  it('CampusCookie rejects mismatched domain attribute', () => {
    expect(() =>
      CampusCookie.parseSetCookie('a=1; Domain=evil.com', new URL('https://sso.hunau.edu.cn/')),
    ).toThrow();
  });

  it('DkywCrypto roundtrips payload and handles HTML-escaped datajson', () => {
    const original = { openid: 'o123', money: 100 };
    const cipher = DkywCrypto.encryptPayload(original);
    expect(cipher.length).toBeGreaterThan(16);
    expect(DkywCrypto.decryptPayload(cipher)).toEqual(original);

    const escaped = `"{&quot;datajson&quot;:&quot;${cipher}&quot;}"`;
    expect(DkywCrypto.decryptServerResponse(escaped)).toEqual(original);
  });

  it('md5Hex matches standard vectors', () => {
    expect(md5Hex('abc')).toBe('900150983cd24fb0d6963f7d28e17f72');
    expect(md5Hex('jsonrpc: hello')).toBe('e9c292d6fcbc004bce7275b7852a111d');
  });

  it('GBK decode falls back to gb18030 and encodeGbkForm encodes Chinese', () => {
    const encoded = encodeGbkForm({ title: '测试标题', empty: 'a b' });
    expect(encoded).toBe('title=%B2%E2%CA%D4%B1%EA%CC%E2&empty=a+b');

    // Invalid UTF-8 sequence that is valid GBK ("测试")
    const gbkBytes = new Uint8Array([0xb2, 0xe2, 0xca, 0xd4]);
    expect(decodeGbkBytes(gbkBytes)).toBe('测试');
  });

  it('AES-GCM session seal & open roundtrips', async () => {
    const secret = 'test-secret-key-at-least-32-chars-long';
    const token = await sealAesGcm(JSON.stringify({ hello: 'world' }), secret);
    const plain = await openAesGcm(token, secret);
    expect(JSON.parse(plain)).toEqual({ hello: 'world' });
    await expect(openAesGcm(token, 'wrong-secret-key-at-least-32-chars')).rejects.toThrow();
  });
});
