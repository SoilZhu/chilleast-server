import { computeRelaxStamp } from './crypto';
import { CampusEndpoints } from './endpoints';
import {
  AuthError,
  CampusError,
  NetworkFailureError,
  SessionExpiredError,
  UpstreamChangedError,
} from './errors';
import type { SessionContext } from './session';

/**
 * Shared JSON-RPC 2.0 + multipart client for `ehall.hunau.edu.cn`.
 * Mirrors `chilleast_core/lib/src/services/ehall_rpc_client.dart`.
 */
export class EhallRpcClient {
  readonly baseUrl: string;
  readonly rpcUrl: string;
  readonly uploadUrl: string;
  readonly oauthUrl: string;
  readonly userAgent: string;

  private cachedAuthUser: Record<string, unknown> | null = null;
  private lastAuthVerified = false;

  constructor(
    private readonly session: SessionContext,
    options?: {
      baseUrl?: string;
      oauthUrl?: string;
      userAgent?: string;
    },
  ) {
    const rawBase = options?.baseUrl ?? CampusEndpoints.ehallBaseUrl;
    this.baseUrl = rawBase.endsWith('/') ? rawBase.slice(0, -1) : rawBase;
    this.rpcUrl = `${this.baseUrl}/mobile/rpc`;
    this.uploadUrl = `${this.baseUrl}/rpc?method=/v2/file/upload`;
    this.oauthUrl = options?.oauthUrl ?? CampusEndpoints.ehallOAuthUrl;
    this.userAgent = options?.userAgent ?? CampusEndpoints.chaoxingUserAgent;
  }

  get authUser(): Record<string, unknown> | null {
    return this.cachedAuthUser;
  }

  invalidateSession(): void {
    this.cachedAuthUser = null;
    this.lastAuthVerified = false;
  }

  async ensureSession(forceRefresh = false): Promise<Record<string, unknown>> {
    if (!forceRefresh) {
      const existing = await this.checkAuthenticated();
      if (existing) {
        this.lastAuthVerified = true;
        this.cachedAuthUser = existing;
        return existing;
      }
    }

    const callbackUrl = await this.followOAuthAuthorize(new URL(this.oauthUrl));
    const qp = callbackUrl.searchParams;
    const code = qp.get('code') ?? '';
    if (!code) {
      throw new AuthError(
        '获取办事大厅登录凭证失败（未返回 OAuth code），请确认学习通登录状态',
        'unauthorized',
      );
    }

    const state = qp.get('state') ?? '128516';
    const loginParams = {
      id: 'id',
      code,
      state,
      cb_url: '%23%2Fcommon',
      agent: 'chaoxing',
      params: {
        appId: qp.get('appId') ?? 'b90d1387d9ea42e7bba56450e6eb7087',
        appKey: qp.get('appKey') ?? 'I7JYq0kU87gKgF2b',
        code,
        fidEnc: qp.get('fidEnc') ?? 'a915b52ee0aa18ad',
        formid: qp.get('formid') ?? '',
        mappId: qp.get('mappId') ?? '4311705',
        state,
        uid: qp.get('uid') ?? '22073114',
        useragent: qp.get('useragent') ?? 'chaoxing',
      },
    };

    const loginRes = await this.rpcWithResponseRaw(
      '/v2/mobile/access/userInfo/loginRelax',
      [loginParams],
      callbackUrl.toString(),
    );
    if (!loginRes.result || typeof loginRes.result !== 'object' || Object.keys(loginRes.result as object).length === 0) {
      throw new AuthError('办事大厅登录换票失败，返回结果为空', 'unauthorized');
    }

    const setCookieNames = loginRes.setCookies
      .map((c) => c.split('=')[0]?.trim() ?? '')
      .filter(Boolean);
    const check = await this.checkAuthenticated();
    this.lastAuthVerified = check !== null;
    if (!check) {
      throw new AuthError(
        `办事大厅登录态校验失败（cookies=[${setCookieNames.join(', ')}]），请尝试重新登录`,
        'unauthorized',
      );
    }
    this.cachedAuthUser = check;
    return check;
  }

  async rpc(
    method: string,
    params?: unknown[] | null,
    options?: { referer?: string; ensureSessionFirst?: boolean },
  ): Promise<unknown> {
    const res = await this.rpcWithResponse(method, params, options);
    return res.result;
  }

  async rpcWithResponse(
    method: string,
    params?: unknown[] | null,
    options?: { referer?: string; ensureSessionFirst?: boolean },
  ): Promise<{ result: unknown; setCookies: string[] }> {
    const ensureFirst = options?.ensureSessionFirst ?? true;
    if (!ensureFirst) {
      return this.rpcWithResponseRaw(method, params ?? null, options?.referer);
    }

    await this.ensureSession();
    try {
      return await this.rpcWithResponseRaw(method, params ?? null, options?.referer);
    } catch (err) {
      if (EhallRpcClient.isUnauthorizedError(err) && this.lastAuthVerified) {
        this.invalidateSession();
        await this.ensureSession(true);
        try {
          return await this.rpcWithResponseRaw(method, params ?? null, options?.referer);
        } catch (retryErr) {
          if (EhallRpcClient.isUnauthorizedError(retryErr)) {
            this.invalidateSession();
          }
          throw retryErr;
        }
      }
      if (EhallRpcClient.isUnauthorizedError(err)) {
        this.invalidateSession();
      }
      throw err;
    }
  }

  async uploadFile(params: {
    instance: string;
    filename: string;
    bytes: Uint8Array;
    contentType?: string;
  }): Promise<Record<string, unknown>> {
    await this.ensureSession();
    try {
      return await this.uploadFileRaw(params);
    } catch (err) {
      if (EhallRpcClient.isUnauthorizedError(err)) {
        this.invalidateSession();
        await this.ensureSession(true);
        return await this.uploadFileRaw(params);
      }
      throw err;
    }
  }

  private async checkAuthenticated(): Promise<Record<string, unknown> | null> {
    try {
      const res = await this.rpcWithResponseRaw('/v2/login/isAuthenticated', null);
      if (res.result && typeof res.result === 'object' && !Array.isArray(res.result)) {
        const obj = res.result as Record<string, unknown>;
        if (Object.keys(obj).length > 0) return obj;
      }
      return null;
    } catch {
      return null;
    }
  }

  private async followOAuthAuthorize(startUri: URL): Promise<URL> {
    let current = startUri;
    for (let hop = 0; hop < 6; hop++) {
      const res = await this.session.http.get(current, {
        followRedirects: false,
        headers: { 'User-Agent': this.userAgent },
      });
      if (res.statusCode >= 400) {
        throw new NetworkFailureError(`办事大厅 OAuth 授权失败: HTTP ${res.statusCode}`);
      }
      const location = res.headers.get('location');
      if (!location) return current;
      const next = new URL(location, current);
      if (next.hostname === 'ehall.hunau.edu.cn' && next.searchParams.has('code')) {
        return next;
      }
      current = next;
    }
    return current;
  }

  private async rpcWithResponseRaw(
    method: string,
    params: unknown[] | null,
    referer?: string,
  ): Promise<{ result: unknown; setCookies: string[] }> {
    const ts = Date.now();
    const url = `${this.rpcUrl}?p=${method}&t=${ts}`;
    const bodyObj: Record<string, unknown> = {
      jsonrpc: '2.0',
      method,
      id: '1',
    };
    if (params !== null) {
      bodyObj.params = params;
    }
    const stamp = computeRelaxStamp(bodyObj, ts);

    const res = await this.session.http.postJson(url, bodyObj, {
      headers: {
        Accept: '*/*',
        'User-Agent': this.userAgent,
        Origin: this.baseUrl,
        Referer: referer ?? `${this.baseUrl}/mobile/index.html`,
        'X-Requested-With': 'XMLHttpRequest',
        'X-User-Lang': 'zh-CN',
        'X-SR-A': stamp,
      },
    });

    if (res.statusCode === 401 || res.statusCode === 403) {
      throw new SessionExpiredError(`办事大厅会话已过期 (HTTP ${res.statusCode})`);
    }
    if (res.statusCode !== 200) {
      throw new NetworkFailureError(`办事大厅接口请求失败 (${method}, HTTP ${res.statusCode})`);
    }

    let decoded: unknown;
    try {
      decoded = JSON.parse(res.body);
    } catch {
      throw new UpstreamChangedError(`办事大厅接口返回格式异常（${method}, HTTP ${res.statusCode}）`);
    }
    if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) {
      throw new UpstreamChangedError(`办事大厅接口返回格式异常（${method}, HTTP ${res.statusCode}）`);
    }
    const map = decoded as Record<string, unknown>;
    if (map.error != null) {
      const err = map.error;
      const msg =
        err && typeof err === 'object'
          ? String((err as Record<string, unknown>).message ?? JSON.stringify(err))
          : String(err);
      const code =
        err && typeof err === 'object' && (err as Record<string, unknown>).code != null
          ? String((err as Record<string, unknown>).code)
          : 'ehall_error';
      throw new CampusError(`办事大厅请求失败：${msg}`, code === '401' || code === '-32001' ? 401 : 400, code);
    }

    const setCookies =
      typeof res.headers.getSetCookie === 'function'
        ? res.headers.getSetCookie()
        : res.headers.get('set-cookie')
          ? [res.headers.get('set-cookie')!]
          : [];

    return { result: map.result ?? null, setCookies };
  }

  private async uploadFileRaw(params: {
    instance: string;
    filename: string;
    bytes: Uint8Array;
    contentType?: string;
  }): Promise<Record<string, unknown>> {
    const formData = new FormData();
    formData.append('fileName', 'uploadFile');
    formData.append('instance', params.instance);
    formData.append(
      'uploadFile',
      new Blob([params.bytes.buffer as ArrayBuffer], {
        type: params.contentType ?? 'application/octet-stream',
      }),
      params.filename,
    );

    const cookieHeader = this.session.cookieJar.cookieHeaderFor(new URL(this.uploadUrl));
    const res = await fetch(this.uploadUrl, {
      method: 'POST',
      headers: {
        ...(cookieHeader ? { Cookie: cookieHeader } : {}),
        Accept: '*/*',
        'User-Agent': this.userAgent,
        Origin: this.baseUrl,
        Referer: `${this.baseUrl}/mobile/index.html`,
        'X-Requested-With': 'XMLHttpRequest',
        'X-User-Lang': 'zh-CN',
      },
      body: formData,
      signal: AbortSignal.timeout(25_000),
    });

    const text = await res.text();
    if (res.status === 401 || res.status === 403) {
      throw new SessionExpiredError(`办事大厅上传会话已过期 (HTTP ${res.status})`);
    }
    let decoded: unknown;
    try {
      decoded = JSON.parse(text);
    } catch {
      throw new UpstreamChangedError(`上传附件返回格式异常（HTTP ${res.status}）`);
    }
    if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) {
      throw new UpstreamChangedError(`上传附件返回格式异常（HTTP ${res.status}）`);
    }
    const map = decoded as Record<string, unknown>;
    if (map.error != null) {
      const err = map.error;
      const msg =
        err && typeof err === 'object'
          ? String((err as Record<string, unknown>).message ?? JSON.stringify(err))
          : String(err);
      throw new CampusError(`上传附件失败：${msg}`, 400, 'upload_error');
    }
    return map;
  }

  static isUnauthorizedError(error: unknown): boolean {
    if (error instanceof SessionExpiredError || error instanceof AuthError) {
      return true;
    }
    if (error instanceof CampusError) {
      const code = error.code;
      const msg = error.message.toLowerCase();
      return (
        code === '401' ||
        code === '403' ||
        code === '-32001' ||
        msg.includes('login error') ||
        msg.includes('未登录') ||
        msg.includes('not login') ||
        msg.includes('unauthenticated') ||
        msg.includes('未授权') ||
        msg.includes('会话已过期') ||
        msg.includes('会话已失效')
      );
    }
    return false;
  }

  static generateUuidV4(): string {
    return crypto.randomUUID();
  }
}
