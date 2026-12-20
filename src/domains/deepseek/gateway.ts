import { CampusEndpoints } from '../../core/endpoints';
import { AuthError, CampusError } from '../../core/errors';
import type { CampusHttpResponse } from '../../core/http';
import type { SessionContext } from '../../core/session';
import { defaultWebVpnCodec, ensureWebVpnSession, requestWithWebVpn } from '../../core/webvpn';

export interface DeepSeekSiteInfo {
  title: string;
  openingStatement: string;
  retrieverResourceEnabled: boolean;
}

export interface DeepSeekConversation {
  id: string;
  name: string;
  introduction: string;
  createdAt: number;
  updatedAt: number;
  pinned: boolean;
}

export interface DeepSeekMessage {
  id: string;
  conversationId: string;
  parentMessageId: string | null;
  query: string;
  answer: string;
  createdAt: number;
  status: string;
  error: string | null;
}

export type DeepSeekStreamEventType =
  | 'workflowStarted'
  | 'nodeStarted'
  | 'nodeFinished'
  | 'messageDelta'
  | 'workflowFinished'
  | 'messageEnd'
  | 'error'
  | 'other';

export interface DeepSeekStreamEvent {
  type: DeepSeekStreamEventType;
  conversationId: string;
  messageId: string;
  taskId: string;
  answerDelta: string;
  errorMessage: string | null;
  rawEvent: string;
}

const BASE_URL = CampusEndpoints.deepseekBaseUrl;
const APP_CODE = CampusEndpoints.deepseekAppCode;

function asInt(val: unknown): number {
  if (typeof val === 'number' && Number.isFinite(val)) return Math.trunc(val);
  if (typeof val === 'string') {
    const parsed = Number.parseInt(val, 10);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  return 0;
}

function asMap(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // ignore
  }
  throw new CampusError('DeepSeek 接口返回格式异常', 502, 'deepseek_invalid_json');
}

export function parseDeepSeekConversation(
  json: Record<string, unknown>,
  pinned = false,
): DeepSeekConversation {
  return {
    id: String(json.id ?? ''),
    name: String(json.name ?? '新对话'),
    introduction: String(json.introduction ?? ''),
    createdAt: asInt(json.created_at),
    updatedAt: asInt(json.updated_at),
    pinned,
  };
}

export function parseDeepSeekMessage(json: Record<string, unknown>): DeepSeekMessage {
  const parent = json.parent_message_id;
  return {
    id: String(json.id ?? ''),
    conversationId: String(json.conversation_id ?? ''),
    parentMessageId: typeof parent === 'string' && parent ? parent : null,
    query: String(json.query ?? ''),
    answer: String(json.answer ?? ''),
    createdAt: asInt(json.created_at),
    status: String(json.status ?? 'normal'),
    error: json.error != null ? String(json.error) : null,
  };
}

export function parseDeepSeekSseLine(rawLine: string): DeepSeekStreamEvent | null {
  const line = rawLine.trim();
  if (!line || !line.startsWith('data:')) return null;
  const payload = line.slice(5).trim();
  if (!payload || payload === '[DONE]') return null;

  let decoded: unknown;
  try {
    decoded = JSON.parse(payload);
  } catch {
    return null;
  }
  if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) {
    return null;
  }
  const map = decoded as Record<string, unknown>;
  const rawEvent = String(map.event ?? '');
  const convId = String(map.conversation_id ?? '');
  const msgId = String(map.message_id ?? map.id ?? '');
  const taskId = String(map.task_id ?? '');

  let type: DeepSeekStreamEventType = 'other';
  switch (rawEvent) {
    case 'workflow_started':
      type = 'workflowStarted';
      break;
    case 'node_started':
      type = 'nodeStarted';
      break;
    case 'node_finished':
      type = 'nodeFinished';
      break;
    case 'message':
    case 'agent_message':
      type = 'messageDelta';
      break;
    case 'workflow_finished':
      type = 'workflowFinished';
      break;
    case 'message_end':
      type = 'messageEnd';
      break;
    case 'error':
      type = 'error';
      break;
  }

  return {
    type,
    conversationId: convId,
    messageId: msgId,
    taskId,
    answerDelta: type === 'messageDelta' ? String(map.answer ?? '') : '',
    errorMessage: type === 'error' ? String(map.message ?? '对话请求失败') : null,
    rawEvent,
  };
}

export async function fetchDeepSeekToken(session: SessionContext): Promise<string> {
  const res: CampusHttpResponse = await requestWithWebVpn(session, 'GET', `${BASE_URL}/api/passport`, {
    headers: {
      Accept: 'application/json',
      'X-App-Code': APP_CODE,
      Origin: BASE_URL,
      Referer: `${BASE_URL}/chat/${APP_CODE}`,
    },
  });

  let data: Record<string, unknown> | null = null;
  try {
    const parsed = JSON.parse(res.body) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      data = parsed as Record<string, unknown>;
    }
  } catch {
    data = null;
  }

  const token = String(data?.access_token ?? data?.token ?? '').trim();
  if (!token) {
    const ct = res.headers.get('content-type') ?? 'unknown';
    const errCode = String(data?.code ?? data?.message ?? '');
    throw new AuthError(
      `获取 DeepSeek 访问令牌失败（HTTP ${res.statusCode}，${ct}${errCode ? `，${errCode}` : ''}）`,
      'deepseek_auth_failed',
    );
  }
  return token;
}

async function resolveAuthHeaders(
  session: SessionContext,
  providedToken?: string,
): Promise<Record<string, string>> {
  const token = providedToken?.trim() || (await fetchDeepSeekToken(session));
  return {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    Origin: BASE_URL,
    Referer: `${BASE_URL}/chat/${APP_CODE}`,
  };
}

export async function fetchDeepSeekSiteInfo(
  session: SessionContext,
  token?: string,
): Promise<DeepSeekSiteInfo> {
  const headers = await resolveAuthHeaders(session, token);
  let title = '湖南农业大学 DeepSeek';
  let openingStatement = '我是湖南农业大学DeepSeek机器人，请问有什么可以帮您的吗？';
  let retrieverResourceEnabled = false;

  try {
    const siteRes = await requestWithWebVpn(session, 'GET', `${BASE_URL}/api/site`, { headers });
    const siteMap = asMap(siteRes.body);
    const site = siteMap.site;
    if (site && typeof site === 'object' && typeof (site as Record<string, unknown>).title === 'string') {
      title = (site as Record<string, unknown>).title as string;
    }
  } catch {
    // use defaults
  }

  try {
    const paramRes = await requestWithWebVpn(session, 'GET', `${BASE_URL}/api/parameters`, { headers });
    const paramMap = asMap(paramRes.body);
    if (typeof paramMap.opening_statement === 'string' && paramMap.opening_statement) {
      openingStatement = paramMap.opening_statement;
    }
    const rr = paramMap.retriever_resource;
    if (rr && typeof rr === 'object' && (rr as Record<string, unknown>).enabled === true) {
      retrieverResourceEnabled = true;
    }
  } catch {
    // use defaults
  }

  return { title, openingStatement, retrieverResourceEnabled };
}

async function fetchConversationPage(
  session: SessionContext,
  headers: Record<string, string>,
  limit: number,
  pinned: boolean,
): Promise<DeepSeekConversation[]> {
  const url = new URL(`${BASE_URL}/api/conversations`);
  url.searchParams.set('limit', String(limit));
  url.searchParams.set('pinned', String(pinned));
  const res = await requestWithWebVpn(session, 'GET', url, { headers });
  const map = asMap(res.body);
  if (!Array.isArray(map.data)) return [];
  return map.data
    .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === 'object'))
    .map((e) => parseDeepSeekConversation(e, pinned));
}

export async function listDeepSeekConversations(
  session: SessionContext,
  limit = 100,
  token?: string,
): Promise<DeepSeekConversation[]> {
  const headers = await resolveAuthHeaders(session, token);
  const [pinned, normal] = await Promise.all([
    fetchConversationPage(session, headers, limit, true),
    fetchConversationPage(session, headers, limit, false),
  ]);
  return [...pinned, ...normal];
}

export async function listDeepSeekMessages(
  session: SessionContext,
  options: { conversationId: string; limit?: number; lastId?: string },
  token?: string,
): Promise<DeepSeekMessage[]> {
  const headers = await resolveAuthHeaders(session, token);
  const url = new URL(`${BASE_URL}/api/messages`);
  url.searchParams.set('conversation_id', options.conversationId);
  url.searchParams.set('limit', String(options.limit ?? 20));
  url.searchParams.set('last_id', options.lastId ?? '');
  const res = await requestWithWebVpn(session, 'GET', url, { headers });
  const map = asMap(res.body);
  if (!Array.isArray(map.data)) return [];
  return map.data
    .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === 'object'))
    .map((e) => parseDeepSeekMessage(e));
}

export async function renameDeepSeekConversation(
  session: SessionContext,
  options: { conversationId: string; name: string },
  token?: string,
): Promise<DeepSeekConversation> {
  const headers = await resolveAuthHeaders(session, token);
  const res = await requestWithWebVpn(
    session,
    'POST',
    `${BASE_URL}/api/conversations/${encodeURIComponent(options.conversationId)}/name`,
    {
      headers,
      body: JSON.stringify({
        auto_generate: false,
        name: options.name.trim(),
      }),
    },
  );
  return parseDeepSeekConversation(asMap(res.body));
}

export async function streamDeepSeekChat(
  session: SessionContext,
  options: {
    query: string;
    conversationId?: string;
    parentMessageId?: string | null;
  },
  token?: string,
): Promise<Response> {
  const headers = await resolveAuthHeaders(session, token);
  const body = JSON.stringify({
    response_mode: 'streaming',
    conversation_id: options.conversationId ?? '',
    files: [],
    query: options.query,
    inputs: {},
    parent_message_id: options.parentMessageId ?? null,
  });

  const target = new URL(`${BASE_URL}/api/chat-messages`);
  const fetchDirect = async (url: URL, extraHeaders?: Record<string, string>) => {
    const reqHeaders = new Headers({
      ...headers,
      Accept: 'text/event-stream',
      ...extraHeaders,
    });
    const cookieHeader = session.cookieJar.cookieHeaderFor(url);
    if (cookieHeader) {
      reqHeaders.set('Cookie', cookieHeader);
    }
    return fetch(url.toString(), {
      method: 'POST',
      headers: reqHeaders,
      body,
      signal: AbortSignal.timeout(120_000),
    });
  };

  let upstream: Response;
  try {
    upstream = await fetchDirect(target);
    if (upstream.status === 483 && (await ensureWebVpnSession(session.http))) {
      const encoded = defaultWebVpnCodec.encode(target);
      const encodedOrigin = defaultWebVpnCodec.encode(new URL(BASE_URL));
      upstream = await fetchDirect(encoded, {
        Origin: encodedOrigin.origin,
        Referer: defaultWebVpnCodec.encode(new URL(`${BASE_URL}/chat/${APP_CODE}`)).toString(),
      });
    }
  } catch (err) {
    if (await ensureWebVpnSession(session.http)) {
      const encoded = defaultWebVpnCodec.encode(target);
      const encodedOrigin = defaultWebVpnCodec.encode(new URL(BASE_URL));
      upstream = await fetchDirect(encoded, {
        Origin: encodedOrigin.origin,
        Referer: defaultWebVpnCodec.encode(new URL(`${BASE_URL}/chat/${APP_CODE}`)).toString(),
      });
    } else {
      throw err;
    }
  }

  const responseHeaders = new Headers();
  responseHeaders.set('Content-Type', upstream.headers.get('content-type') ?? 'text/event-stream; charset=utf-8');
  responseHeaders.set('Cache-Control', upstream.headers.get('cache-control') ?? 'no-cache');
  return new Response(upstream.body, {
    status: upstream.status,
    headers: responseHeaders,
  });
}

export async function stopDeepSeekMessage(
  session: SessionContext,
  taskId: string,
  token?: string,
): Promise<void> {
  const trimmed = taskId.trim();
  if (!trimmed) return;
  const headers = await resolveAuthHeaders(session, token);
  await requestWithWebVpn(session, 'POST', `${BASE_URL}/api/chat-messages/${encodeURIComponent(trimmed)}/stop`, {
    headers,
  });
}
