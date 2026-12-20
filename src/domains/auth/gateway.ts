import { CampusCookieJar } from '../../core/cookie-jar';
import { encryptCimsPassword } from '../../core/crypto';
import { CampusEndpoints } from '../../core/endpoints';
import { AuthError, NetworkFailureError, SessionExpiredError } from '../../core/errors';
import { CampusHttpClient, type CampusHttpResponse } from '../../core/http';
import type { PortalIdentity, SessionContext } from '../../core/session';
import { parseCimsBootstrap, parsePortalIdentity } from './cims';

function isTrustedUri(
  url: URL,
  allowPortalRedirects: boolean,
  ssoBaseUrl: string = CampusEndpoints.ssoBaseUrl,
  portalBaseUrl: string = CampusEndpoints.portalBaseUrl,
): boolean {
  const ssoHost = new URL(ssoBaseUrl).hostname;
  const portalHost = new URL(portalBaseUrl).hostname;
  if (url.protocol !== 'https:' || (url.port !== '' && url.port !== '443') || url.username !== '') {
    return false;
  }
  if (!allowPortalRedirects) {
    return url.hostname === ssoHost;
  }
  const allowed = new Set([
    ssoHost,
    portalHost,
    CampusEndpoints.chaoxingPassportHost,
    CampusEndpoints.chaoxingPassportApiHost,
  ]);
  return allowed.has(url.hostname);
}

function assertCimsApiOk(response: CampusHttpResponse): Record<string, unknown> {
  let decoded: unknown;
  try {
    decoded = JSON.parse(response.body);
  } catch {
    throw new AuthError('认证接口返回结构异常', 'cims_bad_shape');
  }
  if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) {
    throw new AuthError('认证接口返回结构异常', 'cims_bad_shape');
  }
  const obj = decoded as Record<string, unknown>;
  const code = String(obj.status ?? '');
  if (code !== '1000') {
    const messages: Record<string, string> = {
      '90091': '需要图形验证码，请在官方页面完成验证，未自动重试',
      '9401': '需要初始化或重置密码，请在官方页面完成',
      '9009': '认证会话已过期或需要其他认证方式，请重新登录',
      '9001': '签名无效，请重新登录',
      '9011': '账号、密码或验证码验证失败，未自动重试',
      '9052': '账号或密码错误，未自动重试',
      '9005': '服务端限制了请求频率，请稍后再试',
    };
    throw new AuthError(messages[code] ?? '认证接口拒绝本次请求', messages[code] ? code : 'auth_rejected');
  }
  return obj;
}

export interface AuthLoginResult {
  cookieJar: CampusCookieJar;
  identity: PortalIdentity;
}

export async function loginWithCredentials(
  username: string,
  password: string,
  options?: {
    ssoBaseUrl?: string;
    portalBaseUrl?: string;
  },
): Promise<AuthLoginResult> {
  const trimmedUser = username.trim();
  if (!trimmedUser || !password) {
    throw new AuthError('账号和密码不能为空', 'missing_credentials');
  }

  const ssoBaseUrl = options?.ssoBaseUrl ?? CampusEndpoints.ssoBaseUrl;
  const portalBaseUrl = options?.portalBaseUrl ?? CampusEndpoints.portalBaseUrl;
  const jar = new CampusCookieJar();
  const client = new CampusHttpClient({ cookieJar: jar });

  const ssoGet = async (
    uri: string | URL,
    opts?: { referer?: URL; ajax?: boolean; followRedirects?: boolean; allowPortalRedirects?: boolean },
  ) => {
    try {
      return await client.get(uri, {
        referer: opts?.referer,
        followRedirects: opts?.followRedirects ?? true,
        maxRedirects: 12,
        headers: {
          ...(opts?.ajax ? { 'X-Requested-With': 'XMLHttpRequest' } : {}),
          Accept: opts?.ajax ? 'application/json' : 'text/html,application/json;q=0.9,*/*;q=0.8',
        },
        guard: (u) => isTrustedUri(u, opts?.allowPortalRedirects ?? false, ssoBaseUrl, portalBaseUrl),
        upgradeInsecureHosts: opts?.allowPortalRedirects
          ? [
              new URL(portalBaseUrl).hostname,
              CampusEndpoints.chaoxingPassportHost,
              CampusEndpoints.chaoxingPassportApiHost,
            ]
          : [],
      });
    } catch (err) {
      if (err instanceof NetworkFailureError) {
        throw new AuthError(`${err.message}，未自动重试`, err.code, err);
      }
      throw err;
    }
  };

  const ssoPostForm = async (
    uri: string | URL,
    fields: Record<string, string> | Array<[string, string]>,
    opts?: { referer?: URL; ajax?: boolean; followRedirects?: boolean },
  ) => {
    try {
      return await client.postForm(uri, fields, {
        referer: opts?.referer,
        followRedirects: opts?.followRedirects ?? true,
        maxRedirects: 12,
        headers: {
          Origin: ssoBaseUrl,
          ...(opts?.ajax ? { 'X-Requested-With': 'XMLHttpRequest' } : {}),
          Accept: opts?.ajax ? 'application/json' : 'text/html,application/json;q=0.9,*/*;q=0.8',
        },
        guard: (u) => isTrustedUri(u, false, ssoBaseUrl, portalBaseUrl),
      });
    } catch (err) {
      if (err instanceof NetworkFailureError) {
        throw new AuthError(`${err.message}，未自动重试`, err.code, err);
      }
      throw err;
    }
  };

  const fusionLoginUri = new URL(`${ssoBaseUrl}/cas/login`);
  fusionLoginUri.searchParams.set('service', `${portalBaseUrl}/login`);

  const page = await ssoGet(fusionLoginUri);
  const state = parseCimsBootstrap(page.body, page.finalUri, ssoBaseUrl);

  const iframe = await ssoGet(state.iframeUri, { referer: state.parentUri });
  if (iframe.finalUri.pathname !== state.iframeUri.pathname) {
    throw new AuthError('认证 iframe 出现非预期跳转', 'cims_iframe_redirected');
  }

  const qrUrl = new URL('api/verify/getqrcode', state.authBase);
  qrUrl.searchParams.set('type', '0');
  qrUrl.searchParams.set('sign', state.sign);
  qrUrl.searchParams.set('username', '');
  qrUrl.searchParams.set('urlCode', state.appUrl);

  const initial = assertCimsApiOk(
    await ssoGet(qrUrl, { referer: state.iframeUri, ajax: true, followRedirects: false }),
  );
  if (!initial.token) {
    throw new AuthError('认证初始化响应缺少 token', 'cims_missing_token');
  }
  const policy = String(initial.policy ?? '');
  const authTypes = String(initial.authtypes ?? '').split(',');
  if (!['0', '1'].includes(policy) || !authTypes.includes('8')) {
    throw new AuthError('本次策略不允许普通密码登录或需要组合认证，请使用官方页面', 'cims_policy_rejected');
  }

  const issuedResp = assertCimsApiOk(
    await ssoPostForm(
      new URL('api/verify/othertype', state.authBase),
      {
        sign: state.sign,
        username: trimmedUser,
        type: '8',
        appUrl: state.appUrl,
      },
      { referer: state.iframeUri, ajax: true, followRedirects: false },
    ),
  );
  const issued = issuedResp.response_body as Record<string, unknown> | undefined;
  if (
    !issued ||
    typeof issued.token !== 'string' ||
    !issued.token ||
    typeof issued.publicKey !== 'string' ||
    !issued.publicKey ||
    typeof issued.encryptor !== 'string' ||
    !issued.encryptor
  ) {
    throw new AuthError('认证响应缺少 token、公钥或加密配置', 'cims_missing_key_material');
  }

  const encrypted = encryptCimsPassword(issued.publicKey, issued.encryptor, password, issued.token);

  const checkedResp = assertCimsApiOk(
    await ssoPostForm(
      new URL('api/verify/checkAuthcode', state.authBase),
      {
        sign: state.sign,
        token: issued.token,
        authcode: encrypted,
        type: '8',
        username: trimmedUser,
        vericode: '',
        verificationcode: '',
        uuid: '',
        appUrl: state.appUrl,
      },
      { referer: state.iframeUri, ajax: true, followRedirects: false },
    ),
  );
  const checkedBody = checkedResp.response_body as Record<string, unknown> | undefined;
  const signed = checkedBody?.usersign;
  if (typeof signed !== 'string' || !/^[A-Z]{4}\|[A-Za-z0-9+/]+=*\|[A-Za-z0-9+/]+=*$/.test(signed)) {
    throw new AuthError('认证接口没有返回有效的 usersign', 'cims_invalid_usersign');
  }

  const fields = state.fields.filter(([k]) => k !== state.signatureField);
  fields.push([state.signatureField, `${signed}:${state.appSignature}`]);

  const submitted = await ssoPostForm(state.postUri, fields, {
    referer: state.parentUri,
    followRedirects: false,
  });
  if (submitted.statusCode === 307 || submitted.statusCode === 308) {
    throw new AuthError('认证请求要求重复提交，已停止以避免重复认证', 'redirect_resubmit_blocked');
  }
  const location = submitted.headers.get('location');
  if (![301, 302, 303].includes(submitted.statusCode) || !location) {
    throw new AuthError('CAS 未返回有效的门户跳转，未重试认证', 'cas_missing_portal_redirect');
  }

  const portal = await ssoGet(new URL(location, state.postUri), { allowPortalRedirects: true });
  const portalHost = new URL(portalBaseUrl).hostname;
  if (
    portal.statusCode !== 200 ||
    portal.finalUri.hostname !== portalHost ||
    portal.finalUri.pathname === '/login' ||
    portal.finalUri.pathname.includes('/cas/login') ||
    portal.body.includes('CIMS.init') ||
    /<input\b[^>]*type\s*=\s*["']?password/i.test(portal.body)
  ) {
    throw new AuthError('SSO 认证成功，但融合门户授权未完成，请重新登录', 'portal_auth_incomplete');
  }

  let identity = parsePortalIdentity(portal.body);
  if (identity && identity.username !== trimmedUser) {
    throw new AuthError('门户返回的账号与本次登录账号不一致，已停止登录', 'portal_identity_mismatch');
  }

  let userId: string | undefined;
  if (!identity) {
    const ssoPortalLoginUri = new URL(`${ssoBaseUrl}/cas/login`);
    ssoPortalLoginUri.searchParams.set('service', `${ssoBaseUrl}/portal/auth/casLogin`);
    await ssoGet(ssoPortalLoginUri);
    const verified = await ssoGet(`${ssoBaseUrl}/portal/user/fetchCurrentUserInfo`, {
      referer: new URL(`${ssoBaseUrl}/portal/main.html`),
      ajax: true,
      followRedirects: false,
    });
    const parsed = JSON.parse(verified.body) as { ok?: boolean; data?: { userId?: string | number; realName?: string } };
    if (!parsed?.ok || !parsed.data?.userId) {
      throw new AuthError('认证已提交，但门户用户信息接口未确认登录成功', 'sso_verify_failed');
    }
    userId = String(parsed.data.userId);
    identity = {
      username: trimmedUser,
      realName: parsed.data.realName || trimmedUser,
      userId,
    };
  }

  return {
    cookieJar: jar,
    identity,
  };
}

export async function verifySsoSession(client: CampusHttpClient): Promise<boolean> {
  try {
    const userInfoUrl = new URL(CampusEndpoints.ssoUserInfoUrl);
    const res = await client.get(userInfoUrl, {
      referer: CampusEndpoints.ssoMainPage,
      followRedirects: false,
      headers: { Accept: 'application/json' },
    });
    if (res.statusCode !== 200 || res.finalUri.toString() !== userInfoUrl.toString()) {
      return false;
    }
    const parsed = JSON.parse(res.body) as { ok?: boolean; data?: { userId?: string | number } };
    return Boolean(parsed?.ok && parsed.data?.userId);
  } catch {
    return false;
  }
}

export async function exchangeCasTicket(
  client: CampusHttpClient,
  opts: {
    serviceUri: string | URL;
    expectedHost: string;
    sessionCookieName?: string;
    upgradeInsecureHosts?: readonly string[];
    referer?: string | URL;
    maxHops?: number;
  },
): Promise<void> {
  const ssoLogin = new URL(CampusEndpoints.ssoLoginUrl);
  const serviceUrl = typeof opts.serviceUri === 'string' ? new URL(opts.serviceUri) : opts.serviceUri;
  ssoLogin.searchParams.set('service', serviceUrl.toString());

  const ssoResp = await client.get(ssoLogin, {
    followRedirects: false,
    headers: { Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' },
  });

  if (ssoResp.statusCode === 200) {
    throw new SessionExpiredError('统一认证已过期，请重新登录');
  }
  if (!CampusHttpClient.isRedirectStatus(ssoResp.statusCode)) {
    throw new NetworkFailureError(
      `无法获取 Service Ticket（HTTP ${ssoResp.statusCode}）`,
      `cas_ticket_http_${ssoResp.statusCode}`,
    );
  }
  const location = ssoResp.headers.get('location');
  if (!location) {
    throw new SessionExpiredError('无法获取 Service Ticket，可能登录已过期');
  }
  const resolved = new URL(location, ssoLogin);
  const ticket = resolved.searchParams.get('ticket');
  if (!ticket) {
    throw new SessionExpiredError('无法获取 Service Ticket，可能登录已过期');
  }

  const ticketUri = new URL(serviceUrl.toString());
  ticketUri.searchParams.set('ticket', ticket);

  const result = await client.get(ticketUri, {
    followRedirects: true,
    maxRedirects: opts.maxHops ?? 10,
    referer: opts.referer,
    upgradeInsecureHosts: opts.upgradeInsecureHosts ?? CampusEndpoints.defaultUpgradeInsecureHosts,
    headers: { Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' },
  });

  if (result.finalUri.hostname.toLowerCase() !== opts.expectedHost.toLowerCase()) {
    throw new SessionExpiredError(`CAS 验证失败: 最终落点不在 ${opts.expectedHost} (${result.finalUri.hostname})`);
  }
  if (result.body.includes('<html') && result.body.includes('cas/login')) {
    throw new SessionExpiredError('CAS 验证失败: 会话未建立');
  }
  if (opts.sessionCookieName && !client.cookieJar.getCookieValue(opts.sessionCookieName, opts.expectedHost)) {
    throw new SessionExpiredError(`子系统会话建立失败（缺少 ${opts.sessionCookieName}）`);
  }
}

export async function acquireWebVpnTicket(client: CampusHttpClient): Promise<void> {
  const vpnBase = new URL(CampusEndpoints.webvpnBaseUrl);
  const vpnLoginCas = new URL(CampusEndpoints.webvpnLoginUrl);
  const ssoTicketReq = new URL(CampusEndpoints.ssoLoginUrl);
  ssoTicketReq.searchParams.set('service', vpnLoginCas.toString());

  await client.get(new URL('/login', vpnBase), { followRedirects: false });
  const ssoRes = await client.get(ssoTicketReq, { followRedirects: false });
  const location = ssoRes.headers.get('location');
  const ticket = location ? new URL(location, ssoTicketReq).searchParams.get('ticket') : null;
  if (CampusHttpClient.isRedirectStatus(ssoRes.statusCode) && ticket) {
    const callbackUrl = new URL(vpnLoginCas.toString());
    callbackUrl.searchParams.set('ticket', ticket);
    await client.get(callbackUrl, { followRedirects: true, maxRedirects: 10 });
  }
}

function extractTokenFromUri(url: URL): string | null {
  const direct = url.searchParams.get('token');
  if (direct) return direct;
  if (url.hash) {
    const qIdx = url.hash.indexOf('?');
    if (qIdx >= 0) {
      const fragParams = new URLSearchParams(url.hash.slice(qIdx + 1));
      const fragToken = fragParams.get('token');
      if (fragToken) return fragToken;
    }
  }
  return null;
}

export async function fetchYdjwxtToken(client: CampusHttpClient, oauthUri?: string): Promise<string> {
  let currentUri = new URL(oauthUri ?? CampusEndpoints.ydjwxtOAuthUrl);
  let referer: URL | undefined;

  for (let step = 0; step < 12; step++) {
    const res = await client.get(currentUri, {
      followRedirects: false,
      referer,
      headers: {
        'User-Agent': CampusEndpoints.chaoxingUserAgent,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
    });

    const fromCurrent = extractTokenFromUri(currentUri);
    if (fromCurrent) return fromCurrent;

    if (CampusHttpClient.isRedirectStatus(res.statusCode)) {
      const location = res.headers.get('location');
      if (!location) break;
      const nextUri = new URL(location, currentUri);
      const fromLoc = extractTokenFromUri(nextUri);
      if (fromLoc) return fromLoc;
      referer = currentUri;
      currentUri = nextUri;
      continue;
    }

    if (res.statusCode === 200) {
      const m = /["']?token["']?\s*[:=,]\s*["']([A-Za-z0-9._-]{16,})["']/i.exec(res.body);
      if (m?.[1]) return m[1];
    }
    break;
  }

  throw new SessionExpiredError('未能从超星 OAuth 获取移动教务 Token，请重新登录');
}

const YDJWXT_TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
const YDJWXT_REFRESH_BUFFER_MS = 5 * 60 * 1000;

export async function getYdjwxtToken(session: SessionContext, forceRefresh = false): Promise<string> {
  const cached = session.state.ydjwxtToken;
  if (!forceRefresh && cached && cached.expiresAt - YDJWXT_REFRESH_BUFFER_MS > Date.now()) {
    return cached.token;
  }
  const token = await fetchYdjwxtToken(session.http);
  session.state.ydjwxtToken = {
    token,
    expiresAt: Date.now() + YDJWXT_TOKEN_TTL_MS,
  };
  session.markStateDirty();
  return token;
}
