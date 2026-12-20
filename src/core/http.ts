import { CampusCookieJar } from './cookie-jar';
import { CampusEndpoints } from './endpoints';
import { NetworkFailureError } from './errors';
import { HttpRetryPolicy, waitForRetry } from './http-retry';

export interface CampusHttpResponse {
  statusCode: number;
  finalUri: URL;
  headers: Headers;
  rawBytes: Uint8Array;
  body: string;
  hops: URL[];
}

export interface RequestOptions {
  headers?: Record<string, string>;
  referer?: string | URL;
  followRedirects?: boolean;
  maxRedirects?: number;
  guard?: (url: URL) => boolean;
  upgradeInsecureHosts?: readonly string[];
  timeoutMs?: number;
  body?: string | Uint8Array;
  decodeBody?: (bytes: Uint8Array) => string;
  retryPolicy?: HttpRetryPolicy;
  idempotent?: boolean;
}

export class CampusHttpClient {
  readonly cookieJar: CampusCookieJar;
  readonly defaultUserAgent: string;
  readonly defaultUpgradeInsecureHosts: readonly string[];
  readonly retryPolicy: HttpRetryPolicy;
  readonly retryDelayFn: (delayMs: number) => Promise<void>;

  constructor(options?: {
    cookieJar?: CampusCookieJar;
    defaultUserAgent?: string;
    defaultUpgradeInsecureHosts?: readonly string[];
    retryPolicy?: HttpRetryPolicy;
    retryDelayFn?: (delayMs: number) => Promise<void>;
  }) {
    this.cookieJar = options?.cookieJar ?? new CampusCookieJar();
    this.defaultUserAgent = options?.defaultUserAgent ?? CampusEndpoints.defaultMobileUserAgent;
    this.defaultUpgradeInsecureHosts =
      options?.defaultUpgradeInsecureHosts ?? CampusEndpoints.defaultUpgradeInsecureHosts;
    this.retryPolicy = options?.retryPolicy ?? HttpRetryPolicy.standard;
    this.retryDelayFn = options?.retryDelayFn ?? waitForRetry;
  }

  static isRedirectStatus(status: number): boolean {
    return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
  }

  private maybeUpgradeHttps(url: URL, hosts: readonly string[]): URL {
    if (url.protocol === 'http:' && hosts.includes(url.hostname.toLowerCase())) {
      const upgraded = new URL(url.toString());
      upgraded.protocol = 'https:';
      return upgraded;
    }
    return url;
  }

  async get(uri: string | URL, options: Omit<RequestOptions, 'body'> = {}): Promise<CampusHttpResponse> {
    return this.request('GET', uri, options);
  }

  async postForm(
    uri: string | URL,
    fields: Record<string, string> | Array<[string, string]>,
    options: Omit<RequestOptions, 'body'> = {},
  ): Promise<CampusHttpResponse> {
    const entries = Array.isArray(fields) ? fields : Object.entries(fields);
    const body = entries
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
      .join('&');
    return this.request('POST', uri, {
      ...options,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        ...options.headers,
      },
      body,
    });
  }

  async postJson(
    uri: string | URL,
    payload: unknown,
    options: Omit<RequestOptions, 'body'> = {},
  ): Promise<CampusHttpResponse> {
    return this.request('POST', uri, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...options.headers,
      },
      body: typeof payload === 'string' ? payload : JSON.stringify(payload),
    });
  }

  async request(
    initialMethod: string,
    uri: string | URL,
    options: RequestOptions = {},
  ): Promise<CampusHttpResponse> {
    const followRedirects = options.followRedirects ?? true;
    const maxRedirects = options.maxRedirects ?? 10;
    const upgradeHosts = options.upgradeInsecureHosts ?? this.defaultUpgradeInsecureHosts;
    const timeoutMs = options.timeoutMs ?? 25_000;

    let currentUrl = this.maybeUpgradeHttps(
      typeof uri === 'string' ? new URL(uri) : new URL(uri.toString()),
      upgradeHosts,
    );
    let method = initialMethod.toUpperCase();
    let body = options.body;
    let referer = options.referer ? String(options.referer) : undefined;
    const hops: URL[] = [];

    for (let hop = 0; hop <= maxRedirects; hop++) {
      if (options.guard && !options.guard(currentUrl)) {
        throw new NetworkFailureError(`Request blocked by host guard: ${currentUrl.hostname}`, 'host_guard_blocked');
      }
      hops.push(currentUrl);

      const reqHeaders = new Headers(options.headers);
      if (!reqHeaders.has('User-Agent')) {
        reqHeaders.set('User-Agent', this.defaultUserAgent);
      }
      if (referer && !reqHeaders.has('Referer')) {
        reqHeaders.set('Referer', referer);
      }
      const cookieHeader = this.cookieJar.cookieHeaderFor(currentUrl);
      if (cookieHeader) {
        reqHeaders.set('Cookie', cookieHeader);
      } else {
        reqHeaders.delete('Cookie');
      }

      let res: Response;
      const policy =
        options.retryPolicy ??
        (options.idempotent ? HttpRetryPolicy.idempotentRead : this.retryPolicy);
      let attempt = 0;
      while (true) {
        try {
          res = await fetch(currentUrl.toString(), {
            method,
            headers: reqHeaders,
            body: method === 'GET' || method === 'HEAD' ? undefined : (body as BodyInit | undefined),
            redirect: 'manual',
            signal: AbortSignal.timeout(timeoutMs),
          });
        } catch (err) {
          if (policy.shouldRetryError(err, attempt, method)) {
            const delayMs = policy.computeDelayMs(attempt);
            attempt++;
            await this.retryDelayFn(delayMs);
            continue;
          }
          throw new NetworkFailureError(
            `上游请求失败 (${currentUrl.hostname}): ${err instanceof Error ? err.message : String(err)}`,
            'network_failure',
            err,
          );
        }

        if (policy.shouldRetryStatus(res.status, attempt, method)) {
          await res.arrayBuffer().catch(() => {});
          const delayMs = policy.computeDelayMs(attempt, {
            retryAfterHeader: res.headers.get('retry-after'),
          });
          attempt++;
          await this.retryDelayFn(delayMs);
          continue;
        }
        break;
      }

      const setCookies =
        typeof res.headers.getSetCookie === 'function'
          ? res.headers.getSetCookie()
          : res.headers.get('set-cookie')
            ? [res.headers.get('set-cookie')!]
            : [];
      if (setCookies.length > 0) {
        this.cookieJar.absorbSetCookieHeaders(setCookies, currentUrl);
      }

      if (followRedirects && CampusHttpClient.isRedirectStatus(res.status)) {
        const location = res.headers.get('location');
        if (!location) {
          const rawBytes = new Uint8Array(await res.arrayBuffer());
          const decode = options.decodeBody ?? ((b: Uint8Array) => new TextDecoder().decode(b));
          return {
            statusCode: res.status,
            finalUri: currentUrl,
            headers: res.headers,
            rawBytes,
            body: decode(rawBytes),
            hops,
          };
        }
        // Drain body before redirecting
        await res.arrayBuffer().catch(() => {});
        referer = currentUrl.toString();
        currentUrl = this.maybeUpgradeHttps(new URL(location, currentUrl), upgradeHosts);
        if (res.status === 301 || res.status === 302 || res.status === 303) {
          if (method !== 'GET' && method !== 'HEAD') {
            method = 'GET';
            body = undefined;
          }
        }
        continue;
      }

      const rawBytes = new Uint8Array(await res.arrayBuffer());
      const decode = options.decodeBody ?? ((b: Uint8Array) => new TextDecoder().decode(b));
      return {
        statusCode: res.status,
        finalUri: currentUrl,
        headers: res.headers,
        rawBytes,
        body: decode(rawBytes),
        hops,
      };
    }

    throw new NetworkFailureError(`重定向次数超过上限 (${maxRedirects})`, 'too_many_redirects');
  }
}
