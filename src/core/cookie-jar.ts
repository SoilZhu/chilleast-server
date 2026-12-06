import { AuthError } from './errors';

export interface SerializedCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  hostOnly: boolean;
  expiresMs?: number;
  secure?: boolean;
  httpOnly?: boolean;
  sameSite?: string;
}

export class CampusCookie {
  readonly name: string;
  readonly value: string;
  readonly domain: string;
  readonly path: string;
  readonly hostOnly: boolean;
  readonly expiresMs?: number;
  readonly secure: boolean;
  readonly httpOnly: boolean;
  readonly sameSite?: string;

  constructor(init: SerializedCookie) {
    this.name = init.name;
    this.value = init.value;
    this.domain = init.domain.toLowerCase();
    this.path = init.path || '/';
    this.hostOnly = init.hostOnly;
    this.expiresMs = init.expiresMs;
    this.secure = init.secure ?? false;
    this.httpOnly = init.httpOnly ?? false;
    this.sameSite = init.sameSite;
  }

  get storageKey(): string {
    return `${this.hostOnly ? 'host' : 'domain'}:${this.domain}|${this.path}|${this.name}`;
  }

  isExpiredAt(nowMs: number): boolean {
    return this.expiresMs !== undefined && this.expiresMs <= nowMs;
  }

  matches(url: URL, nowMs = Date.now()): boolean {
    if (this.isExpiredAt(nowMs)) return false;
    if (this.secure && url.protocol !== 'https:') return false;

    const host = url.hostname.toLowerCase();
    if (this.hostOnly) {
      if (host !== this.domain) return false;
    } else {
      if (host !== this.domain && !host.endsWith(`.${this.domain}`)) return false;
    }

    const reqPath = url.pathname || '/';
    return CampusCookie.pathMatches(this.path, reqPath);
  }

  toJSON(): SerializedCookie {
    return {
      name: this.name,
      value: this.value,
      domain: this.domain,
      path: this.path,
      hostOnly: this.hostOnly,
      ...(this.expiresMs !== undefined ? { expiresMs: this.expiresMs } : {}),
      ...(this.secure ? { secure: true } : {}),
      ...(this.httpOnly ? { httpOnly: true } : {}),
      ...(this.sameSite !== undefined ? { sameSite: this.sameSite } : {}),
    };
  }

  static pathMatches(cookiePath: string, requestPath: string): boolean {
    if (cookiePath === requestPath) return true;
    if (!requestPath.startsWith(cookiePath)) return false;
    if (cookiePath.endsWith('/')) return true;
    return requestPath.length > cookiePath.length && requestPath[cookiePath.length] === '/';
  }

  static defaultPath(requestPath: string): string {
    if (!requestPath || !requestPath.startsWith('/') || requestPath === '/') return '/';
    const idx = requestPath.lastIndexOf('/');
    if (idx <= 0) return '/';
    return requestPath.slice(0, idx);
  }

  static splitSetCookieHeaders(headers: string[]): string[] {
    const result: string[] = [];
    for (const header of headers) {
      if (!header.trim()) continue;
      for (const part of header.split(/,(?=\s*[^;,=\s]+=)/)) {
        const trimmed = part.trim();
        if (trimmed) result.push(trimmed);
      }
    }
    return result;
  }

  static parseSetCookie(header: string, requestUrl: URL, nowMs = Date.now()): CampusCookie | null {
    const parts = header.split(';');
    const first = parts[0]?.trim();
    if (!first) return null;
    const eqIdx = first.indexOf('=');
    if (eqIdx <= 0) return null;
    const name = first.slice(0, eqIdx).trim();
    const value = first.slice(eqIdx + 1).trim();
    if (!name) return null;

    const reqHost = requestUrl.hostname.toLowerCase();
    let domain = reqHost;
    let hostOnly = true;
    let path = CampusCookie.defaultPath(requestUrl.pathname || '/');
    let expiresMs: number | undefined;
    let maxAgeSeen = false;
    let secure = false;
    let httpOnly = false;
    let sameSite: string | undefined;

    for (let i = 1; i < parts.length; i++) {
      const attr = parts[i]?.trim();
      if (!attr) continue;
      const attrEq = attr.indexOf('=');
      const attrName = (attrEq === -1 ? attr : attr.slice(0, attrEq)).trim().toLowerCase();
      const attrVal = attrEq === -1 ? '' : attr.slice(attrEq + 1).trim();

      switch (attrName) {
        case 'domain': {
          const clean = attrVal.replace(/^\.+/, '').toLowerCase();
          if (clean) {
            if (reqHost !== clean && !reqHost.endsWith(`.${clean}`)) {
              throw new AuthError(`拒绝非匹配域名 Cookie: ${clean}`, 'cookie_domain_mismatch');
            }
            domain = clean;
            hostOnly = false;
          }
          break;
        }
        case 'path':
          if (attrVal.startsWith('/')) path = attrVal;
          break;
        case 'max-age': {
          const secs = Number.parseInt(attrVal, 10);
          if (!Number.isNaN(secs)) {
            maxAgeSeen = true;
            expiresMs = secs <= 0 ? 0 : nowMs + secs * 1000;
          }
          break;
        }
        case 'expires':
          if (!maxAgeSeen) {
            const parsed = Date.parse(attrVal);
            if (!Number.isNaN(parsed)) {
              expiresMs = parsed;
            }
          }
          break;
        case 'secure':
          secure = true;
          break;
        case 'httponly':
          httpOnly = true;
          break;
        case 'samesite':
          if (attrVal) sameSite = attrVal;
          break;
      }
    }

    return new CampusCookie({
      name,
      value,
      domain,
      path,
      hostOnly,
      expiresMs,
      secure,
      httpOnly,
      sameSite,
    });
  }
}

export class CampusCookieJar {
  private readonly cookies = new Map<string, CampusCookie>();
  private dirty = false;

  constructor(initial: SerializedCookie[] = []) {
    for (const item of initial) {
      const c = new CampusCookie(item);
      this.cookies.set(c.storageKey, c);
    }
  }

  get isDirty(): boolean {
    return this.dirty;
  }

  markClean(): void {
    this.dirty = false;
  }

  get all(): CampusCookie[] {
    return [...this.cookies.values()];
  }

  setCookie(cookie: CampusCookie, nowMs = Date.now()): void {
    if (cookie.isExpiredAt(nowMs)) {
      if (this.cookies.delete(cookie.storageKey)) {
        this.dirty = true;
      }
      return;
    }
    const existing = this.cookies.get(cookie.storageKey);
    if (!existing || existing.value !== cookie.value || existing.expiresMs !== cookie.expiresMs) {
      this.dirty = true;
    }
    this.cookies.set(cookie.storageKey, cookie);
  }

  absorbSetCookieHeaders(headers: string[], requestUrl: URL, nowMs = Date.now()): void {
    for (const raw of CampusCookie.splitSetCookieHeaders(headers)) {
      const parsed = CampusCookie.parseSetCookie(raw, requestUrl, nowMs);
      if (parsed) {
        this.setCookie(parsed, nowMs);
      }
    }
  }

  cookieHeaderFor(url: URL, nowMs = Date.now()): string | undefined {
    const matched = [...this.cookies.values()]
      .filter((c) => c.matches(url, nowMs))
      .sort((a, b) => b.path.length - a.path.length);
    if (matched.length === 0) return undefined;
    return matched.map((c) => `${c.name}=${c.value}`).join('; ');
  }

  getCookieValue(name: string, host?: string): string | undefined {
    const nowMs = Date.now();
    for (const c of this.cookies.values()) {
      if (c.isExpiredAt(nowMs)) continue;
      if (c.name !== name) continue;
      if (host && c.domain !== host.toLowerCase() && !host.toLowerCase().endsWith(`.${c.domain}`)) {
        continue;
      }
      return c.value;
    }
    return undefined;
  }

  toJSON(): SerializedCookie[] {
    const nowMs = Date.now();
    return [...this.cookies.values()]
      .filter((c) => !c.isExpiredAt(nowMs))
      .map((c) => c.toJSON());
  }

  static fromJSON(data: SerializedCookie[]): CampusCookieJar {
    return new CampusCookieJar(data);
  }
}
