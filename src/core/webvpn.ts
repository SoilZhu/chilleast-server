import { aes128Cfb128Decrypt, aes128Cfb128Encrypt } from './crypto';
import { CampusEndpoints } from './endpoints';
import type { CampusHttpClient, CampusHttpResponse, RequestOptions } from './http';
import type { SessionContext } from './session';

export const WEBVPN_TICKET_COOKIE = 'wengine_vpn_ticketwebvpn_hunau_edu_cn';

export type CampusProxyMode = 'auto' | 'direct' | 'webvpn';

const ENCODED_PATH_PATTERN = /^\/(https?)(?:-(\d+))?\/([0-9a-fA-F]{32,})(\/.*)?$/;

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i]!.toString(16).padStart(2, '0');
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array | null {
  if (hex.length % 2 !== 0) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    const byte = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    if (Number.isNaN(byte)) return null;
    out[i] = byte;
  }
  return out;
}

function isDefaultPort(scheme: string, port: string): boolean {
  return (scheme === 'http' && port === '80') || (scheme === 'https' && port === '443');
}

/**
 * Bidirectional URL encoder/decoder for HUNAU's wengine-vpn (`webvpn.hunau.edu.cn`).
 * Mirrors `chilleast_core/lib/src/crypto/webvpn_url.dart`.
 */
export class WebVpnUrlCodec {
  static readonly defaultVpnHost = 'webvpn.hunau.edu.cn';
  static readonly defaultKeyAndIv = 'wwwvpnisthebest!';
  static readonly defaultExcludedHosts: readonly string[] = [
    'sso.hunau.edu.cn',
    'webvpn.hunau.edu.cn',
  ];

  readonly vpnHost: string;
  readonly excludedHosts: Set<string>;
  private readonly keyBytes: Uint8Array;
  private readonly ivBytes: Uint8Array;
  private readonly ivHex: string;

  constructor(options?: {
    vpnHost?: string;
    keyAndIv?: string;
    excludedHosts?: Iterable<string>;
  }) {
    this.vpnHost = options?.vpnHost ?? WebVpnUrlCodec.defaultVpnHost;
    const keyAndIv = options?.keyAndIv ?? WebVpnUrlCodec.defaultKeyAndIv;
    this.keyBytes = new TextEncoder().encode(keyAndIv);
    this.ivBytes = new TextEncoder().encode(keyAndIv);
    this.ivHex = bytesToHex(this.ivBytes);
    const hosts = options?.excludedHosts ?? WebVpnUrlCodec.defaultExcludedHosts;
    this.excludedHosts = new Set(Array.from(hosts, (h) => h.toLowerCase()));
  }

  shouldProxy(uri: URL): boolean {
    const scheme = uri.protocol.replace(':', '').toLowerCase();
    if (scheme !== 'http' && scheme !== 'https') return false;
    const host = uri.hostname.toLowerCase();
    if (!host) return false;
    if (this.excludedHosts.has(host)) return false;
    return host === 'hunau.edu.cn' || host.endsWith('.hunau.edu.cn');
  }

  isWebVpnUri(uri: URL): boolean {
    if (uri.hostname.toLowerCase() !== this.vpnHost.toLowerCase()) return false;
    return ENCODED_PATH_PATTERN.test(uri.pathname);
  }

  isWebVpnLoginUri(uri: URL): boolean {
    if (uri.hostname.toLowerCase() !== this.vpnHost.toLowerCase()) return false;
    const path = uri.pathname.toLowerCase();
    return path === '/login' || path.startsWith('/login/');
  }

  encode(uri: URL): URL {
    if (!this.shouldProxy(uri)) return uri;
    const scheme = uri.protocol.replace(':', '').toLowerCase();
    const encryptedHost = this.encryptHost(uri.hostname);
    const prefix =
      uri.port && !isDefaultPort(scheme, uri.port) ? `/${scheme}-${uri.port}` : `/${scheme}`;
    const encodedPath = `${prefix}/${encryptedHost}${uri.pathname}`;
    const out = new URL(`https://${this.vpnHost}${encodedPath}`);
    out.search = uri.search;
    out.hash = uri.hash;
    return out;
  }

  decode(uri: URL): URL {
    if (uri.hostname.toLowerCase() !== this.vpnHost.toLowerCase()) return uri;
    const match = ENCODED_PATH_PATTERN.exec(uri.pathname);
    if (!match) return uri;

    const scheme = match[1]!;
    const portText = match[2];
    const hexPayload = match[3]!;
    const restPath = match[4] ?? '';

    const decodedHost = this.decryptHost(hexPayload);
    if (!decodedHost) return uri;

    const portPart = portText ? `:${portText}` : '';
    const out = new URL(`${scheme}://${decodedHost}${portPart}${restPath || '/'}`);
    if (!restPath) out.pathname = '/';
    out.search = uri.search;
    out.hash = uri.hash;
    return out;
  }

  encryptHost(host: string): string {
    const hostBytes = new TextEncoder().encode(host);
    const paddedLength =
      hostBytes.length % 16 === 0
        ? hostBytes.length
        : hostBytes.length + (16 - (hostBytes.length % 16));
    const plainBytes = new Uint8Array(paddedLength);
    plainBytes.set(hostBytes, 0);
    // Match wengine-vpn padding with ASCII '0' (0x30).
    for (let i = hostBytes.length; i < paddedLength; i++) {
      plainBytes[i] = 0x30;
    }
    const encrypted = aes128Cfb128Encrypt(plainBytes, this.keyBytes, this.ivBytes);
    const cipherHex = bytesToHex(encrypted).slice(0, hostBytes.length * 2);
    return `${this.ivHex}${cipherHex}`;
  }

  decryptHost(hexPayload: string): string | null {
    if (hexPayload.length <= 32 || hexPayload.length % 2 !== 0) return null;
    const ivBytes = hexToBytes(hexPayload.slice(0, 32));
    const cipherBytes = hexToBytes(hexPayload.slice(32));
    if (!ivBytes || !cipherBytes || cipherBytes.length === 0) return null;

    const paddedLength =
      cipherBytes.length % 16 === 0
        ? cipherBytes.length
        : cipherBytes.length + (16 - (cipherBytes.length % 16));
    const paddedCipher = new Uint8Array(paddedLength);
    paddedCipher.set(cipherBytes, 0);

    const decrypted = aes128Cfb128Decrypt(paddedCipher, this.keyBytes, ivBytes);
    try {
      return new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(
        decrypted.subarray(0, cipherBytes.length),
      );
    } catch {
      return null;
    }
  }
}

export const defaultWebVpnCodec = new WebVpnUrlCodec();

export async function ensureWebVpnSession(
  http: CampusHttpClient,
  force = false,
): Promise<boolean> {
  if (!force && http.cookieJar.getCookieValue(WEBVPN_TICKET_COOKIE, WebVpnUrlCodec.defaultVpnHost)) {
    return true;
  }

  try {
    const res = await http.get(CampusEndpoints.webvpnLoginUrl, {
      followRedirects: true,
      maxRedirects: 10,
      timeoutMs: 15_000,
    });
    const hasTicket = Boolean(
      http.cookieJar.getCookieValue(WEBVPN_TICKET_COOKIE, WebVpnUrlCodec.defaultVpnHost),
    );
    return (
      hasTicket ||
      (res.statusCode >= 200 &&
        res.statusCode < 400 &&
        !defaultWebVpnCodec.isWebVpnLoginUri(res.finalUri))
    );
  } catch {
    return false;
  }
}

export async function requestWithWebVpn(
  session: SessionContext,
  method: string,
  uri: string | URL,
  options: RequestOptions = {},
  codec: WebVpnUrlCodec = defaultWebVpnCodec,
): Promise<CampusHttpResponse> {
  const target = typeof uri === 'string' ? new URL(uri) : new URL(uri.toString());
  const shouldEncode = codec.shouldProxy(target);

  if (shouldEncode && target.protocol === 'http:') {
    await ensureWebVpnSession(session.http);
    const encoded = codec.encode(target);
    const encodedReferer = options.referer
      ? codec.encode(typeof options.referer === 'string' ? new URL(options.referer) : options.referer)
      : undefined;
    return session.http.request(method, encoded, {
      ...options,
      referer: encodedReferer,
    });
  }

  try {
    const directRes = await session.http.request(method, target, options);
    if (shouldEncode && directRes.statusCode === 483) {
      const ok = await ensureWebVpnSession(session.http);
      if (ok) {
        const encoded = codec.encode(target);
        const encodedReferer = options.referer
          ? codec.encode(
              typeof options.referer === 'string' ? new URL(options.referer) : options.referer,
            )
          : undefined;
        return session.http.request(method, encoded, {
          ...options,
          referer: encodedReferer,
        });
      }
    }
    return directRes;
  } catch (err) {
    if (!shouldEncode) throw err;
    const ok = await ensureWebVpnSession(session.http);
    if (!ok) throw err;
    const encoded = codec.encode(target);
    const encodedReferer = options.referer
      ? codec.encode(typeof options.referer === 'string' ? new URL(options.referer) : options.referer)
      : undefined;
    return session.http.request(method, encoded, {
      ...options,
      referer: encodedReferer,
    });
  }
}
