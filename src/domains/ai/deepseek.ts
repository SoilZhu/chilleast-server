import { CampusEndpoints } from '../../core/endpoints';
import { AuthError, CampusError, NetworkFailureError, UpstreamChangedError } from '../../core/errors';
import { WebVpnUrlCodec } from '../../core/webvpn';
import type { SessionContext } from '../../core/session';

const DEEPSEEK_BASE = CampusEndpoints.deepseekBaseUrl;
const DEEPSEEK_APP_CODE = CampusEndpoints.deepseekAppCode;
const webvpn = new WebVpnUrlCodec();

function buildUrl(path: string, useWebVpn = false): string {
  const raw = new URL(`${DEEPSEEK_BASE}${path}`);
  return useWebVpn ? webvpn.encode(raw).toString() : raw.toString();
}

async function fetchWithWebVpnFallback(
  session: SessionContext,
  path: string,
  init: {
    method: 'GET' | 'POST';
    headers?: Record<string, string>;
    body?: string;
    timeoutMs?: number;
  },
): Promise<{ status: number; headers: Headers; body: string; viaWebVpn: boolean }> {
  let direct: { statusCode: number; headers: Headers; body: string };
  try {
    direct = await session.http.request(init.method, buildUrl(path, false), {
      headers: init.headers,
      body: init.body,
      timeoutMs: init.timeoutMs,
    });
  } catch (err) {
    if (err instanceof NetworkFailureError) {
      const vpn = await session.http.request(init.method, buildUrl(path, true), {
        headers: init.headers,
        body: init.body,
        timeoutMs: init.timeoutMs,
      });
      return { status: vpn.statusCode, headers: vpn.headers, body: vpn.body, viaWebVpn: true };
    }
    throw err;
  }
  // Auto fallback to WebVPN on 483 (campus network restriction)
  if (direct.statusCode === 483) {
    const vpn = await session.http.request(init.method, buildUrl(path, true), {
      headers: init.headers,
      body: init.body,
      timeoutMs: init.timeoutMs,
    });
    return { status: vpn.statusCode, headers: vpn.headers, body: vpn.body, viaWebVpn: true };
  }
  return { status: direct.statusCode, headers: direct.headers, body: direct.body, viaWebVpn: false };
}

function asMap(raw: string): Record<string, unknown> {
  try {
    const decoded = JSON.parse(raw);
    if (decoded && typeof decoded === 'object' && !Array.isArray(decoded)) {
      return decoded as Record<string, unknown>;
    }
  } catch {
    // fall through
  }
  throw new UpstreamChangedError('DeepSeek 接口返回格式异常');
}

export async function deepseekFetchToken(session: SessionContext): Promise<string> {
  const res = await fetchWithWebVpnFallback(session, '/api/passport', {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      'X-App-Code': DEEPSEEK_APP_CODE,
      Origin: DEEPSEEK_BASE,
      Referer: `${DEEPSEEK_BASE}/chat/${DEEPSEEK_APP_CODE}`,
    },
  });
  let data: Record<string, unknown> | null = null;
  try {
    const decoded = JSON.parse(res.body);
    if (decoded && typeof decoded === 'object' && !Array.isArray(decoded)) {
      data = decoded as Record<string, unknown>;
    }
  } catch {
    data = null;
  }
  const token = String(data?.access_token ?? data?.token ?? '').trim();
  if (!token) {
    const contentType = res.headers.get('content-type') ?? 'unknown';
    const errCode = String(data?.code ?? data?.message ?? '');
    throw new AuthError(
      `获取 DeepSeek 访问令牌失败（HTTP ${res.status}，${contentType}${errCode ? `，${errCode}` : ''}）`,
      'unauthorized',
    );
  }
  return token;
}

function authHeaders(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    Origin: DEEPSEEK_BASE,
    Referer: `${DEEPSEEK_BASE}/chat/${DEEPSEEK_APP_CODE}`,
  };
}

export async function resolveDeepSeekToken(
  session: SessionContext,
  providedToken?: string | null,
): Promise<string> {
  const trimmed = providedToken?.trim();
  if (trimmed) return trimmed;
  return deepseekFetchToken(session);
}

export async function deepseekFetchSiteInfo(
  session: SessionContext,
  providedToken?: string | null,
): Promise<{ title: string; openingStatement: string; retrieverResourceEnabled: boolean }> {
  const token = await resolveDeepSeekToken(session, providedToken);
  const headers = authHeaders(token);
  let title = '湖南农业大学 DeepSeek';
  let openingStatement = '我是湖南农业大学DeepSeek机器人，请问有什么可以帮您的吗？';
  let retrieverResourceEnabled = false;

  try {
    const siteResp = await fetchWithWebVpnFallback(session, '/api/site', { method: 'GET', headers });
    const siteMap = asMap(siteResp.body);
    const site = siteMap.site;
    if (site && typeof site === 'object' && typeof (site as Record<string, unknown>).title === 'string') {
      title = String((site as Record<string, unknown>).title);
    }
  } catch {
    // non-fatal
  }

  try {
    const paramResp = await fetchWithWebVpnFallback(session, '/api/parameters', {
      method: 'GET',
      headers,
    });
    const paramMap = asMap(paramResp.body);
    if (typeof paramMap.opening_statement === 'string' && paramMap.opening_statement) {
      openingStatement = paramMap.opening_statement;
    }
    const rr = paramMap.retriever_resource;
    if (rr && typeof rr === 'object' && (rr as Record<string, unknown>).enabled === true) {
      retrieverResourceEnabled = true;
    }
  } catch {
    // non-fatal
  }

  return { title, openingStatement, retrieverResourceEnabled };
}

export async function deepseekListConversations(
  session: SessionContext,
  limit = 100,
  providedToken?: string | null,
): Promise<unknown[]> {
  const token = await resolveDeepSeekToken(session, providedToken);
  const headers = authHeaders(token);
  const [pinnedRes, normalRes] = await Promise.all([
    fetchWithWebVpnFallback(session, `/api/conversations?limit=${limit}&pinned=true`, {
      method: 'GET',
      headers,
    }),
    fetchWithWebVpnFallback(session, `/api/conversations?limit=${limit}&pinned=false`, {
      method: 'GET',
      headers,
    }),
  ]);
  if (pinnedRes.status >= 400) {
    throw new CampusError(`获取置顶会话列表失败 (HTTP ${pinnedRes.status})`, 502, 'deepseek_error');
  }
  if (normalRes.status >= 400) {
    throw new CampusError(`获取会话列表失败 (HTTP ${normalRes.status})`, 502, 'deepseek_error');
  }
  const mapPinned = (raw: string, pinned: boolean) => {
    const obj = asMap(raw);
    const list = Array.isArray(obj.data) ? obj.data : [];
    return list
      .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === 'object'))
      .map((e) => ({ ...e, pinned }));
  };
  return [...mapPinned(pinnedRes.body, true), ...mapPinned(normalRes.body, false)];
}

export async function deepseekListMessages(
  session: SessionContext,
  opts: { conversationId: string; limit?: number; lastId?: string },
  providedToken?: string | null,
): Promise<unknown[]> {
  const token = await resolveDeepSeekToken(session, providedToken);
  const qs = new URLSearchParams({
    conversation_id: opts.conversationId,
    limit: String(opts.limit ?? 20),
    last_id: opts.lastId ?? '',
  });
  const res = await fetchWithWebVpnFallback(session, `/api/messages?${qs.toString()}`, {
    method: 'GET',
    headers: authHeaders(token),
  });
  if (res.status >= 400) {
    throw new CampusError(`获取消息记录失败 (HTTP ${res.status})`, 502, 'deepseek_error');
  }
  const obj = asMap(res.body);
  return Array.isArray(obj.data) ? obj.data : [];
}

export async function deepseekRenameConversation(
  session: SessionContext,
  opts: { conversationId: string; name: string },
  providedToken?: string | null,
): Promise<Record<string, unknown>> {
  const token = await resolveDeepSeekToken(session, providedToken);
  const res = await fetchWithWebVpnFallback(
    session,
    `/api/conversations/${encodeURIComponent(opts.conversationId)}/name`,
    {
      method: 'POST',
      headers: authHeaders(token),
      body: JSON.stringify({ auto_generate: false, name: opts.name.trim() }),
    },
  );
  if (res.status >= 400) {
    throw new CampusError(`重命名会话失败 (HTTP ${res.status})`, 502, 'deepseek_error');
  }
  return asMap(res.body);
}

export async function deepseekSendMessageStream(
  session: SessionContext,
  opts: { query: string; conversationId?: string; parentMessageId?: string | null },
  providedToken?: string | null,
): Promise<Response> {
  const token = await resolveDeepSeekToken(session, providedToken);
  const headers = {
    ...authHeaders(token),
    Accept: 'text/event-stream',
  };
  const body = JSON.stringify({
    response_mode: 'streaming',
    conversation_id: opts.conversationId ?? '',
    files: [],
    query: opts.query,
    inputs: {},
    parent_message_id: opts.parentMessageId ?? null,
  });

  const cookieHeader = session.cookieJar.cookieHeaderFor(new URL(DEEPSEEK_BASE));
  const reqHeaders = new Headers(headers);
  if (cookieHeader) reqHeaders.set('Cookie', cookieHeader);

  const sendViaWebVpn = async (): Promise<Response> => {
    const vpnUrl = buildUrl('/api/chat-messages', true);
    const vpnCookie = session.cookieJar.cookieHeaderFor(new URL(vpnUrl));
    if (vpnCookie) reqHeaders.set('Cookie', vpnCookie);
    return fetch(vpnUrl, {
      method: 'POST',
      headers: reqHeaders,
      body,
      signal: AbortSignal.timeout(120_000),
    });
  };

  let upstream: Response;
  try {
    try {
      upstream = await fetch(buildUrl('/api/chat-messages', false), {
        method: 'POST',
        headers: reqHeaders,
        body,
        signal: AbortSignal.timeout(120_000),
      });
      if (upstream.status === 483) {
        upstream = await sendViaWebVpn();
      }
    } catch {
      upstream = await sendViaWebVpn();
    }
  } catch (err) {
    throw new NetworkFailureError(
      `DeepSeek 请求失败: ${err instanceof Error ? err.message : String(err)}`,
      'network_failure',
      err,
    );
  }

  return new Response(upstream.body, {
    status: upstream.status,
    headers: {
      'Content-Type': upstream.headers.get('content-type') ?? 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
    },
  });
}

export async function deepseekStopMessage(
  session: SessionContext,
  taskId: string,
  providedToken?: string | null,
): Promise<{ stopped: boolean }> {
  const trimmed = taskId.trim();
  if (!trimmed) return { stopped: false };
  const token = await resolveDeepSeekToken(session, providedToken);
  const res = await fetchWithWebVpnFallback(
    session,
    `/api/chat-messages/${encodeURIComponent(trimmed)}/stop`,
    {
      method: 'POST',
      headers: authHeaders(token),
    },
  );
  if (res.status >= 400) {
    throw new CampusError(`停止生成失败 (HTTP ${res.status})`, 502, 'deepseek_error');
  }
  return { stopped: true };
}
