import { Hono } from 'hono';
import type { Env } from '../../env';
import { BadRequestError, okJson } from '../../core/errors';
import { requireSession } from '../../core/middleware';
import {
  fetchDeepSeekSiteInfo,
  fetchDeepSeekToken,
  listRawDeepSeekConversations,
  listRawDeepSeekMessages,
  renameRawDeepSeekConversation,
  stopRawDeepSeekMessage,
  streamDeepSeekChat,
} from '../deepseek/gateway';

const BLOCKED_HOSTS = new Set(['localhost', '127.0.0.1', '0.0.0.0', '::1', '[::1]']);

export function validateAiProxyUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new BadRequestError('无效的目标 URL', 'bad_request');
  }

  if (parsed.protocol !== 'https:') {
    throw new BadRequestError('AI 代理仅支持 HTTPS 目标地址', 'bad_request');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    BLOCKED_HOSTS.has(host) ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^10\./.test(host) ||
    /^127\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  ) {
    throw new BadRequestError('禁止代理内网或保留地址', 'bad_request');
  }

  return parsed;
}

const STRIPPED_HEADERS = new Set([
  'host',
  'origin',
  'referer',
  'cookie',
  'content-length',
  'x-client-session',
]);

export const aiRoutes = new Hono<{ Bindings: Env }>();
aiRoutes.use('*', requireSession);

aiRoutes.post('/proxy', async (c) => {
  const payload = await c.req.json<{
    url?: string;
    method?: string;
    headers?: Record<string, string>;
    body?: unknown;
  }>();

  if (!payload.url) {
    throw new BadRequestError('缺少 url 参数', 'bad_request');
  }

  const target = validateAiProxyUrl(payload.url);
  const method = (payload.method ?? 'POST').toUpperCase();
  if (!['GET', 'POST'].includes(method)) {
    throw new BadRequestError('仅支持 GET 或 POST 方法', 'bad_request');
  }

  const forwardHeaders = new Headers();
  if (payload.headers) {
    for (const [k, v] of Object.entries(payload.headers)) {
      if (!STRIPPED_HEADERS.has(k.toLowerCase()) && typeof v === 'string') {
        forwardHeaders.set(k, v);
      }
    }
  }

  let bodyInit: string | undefined;
  if (method !== 'GET' && payload.body !== undefined) {
    bodyInit = typeof payload.body === 'string' ? payload.body : JSON.stringify(payload.body);
    if (!forwardHeaders.has('Content-Type')) {
      forwardHeaders.set('Content-Type', 'application/json');
    }
  }

  const upstream = await fetch(target.toString(), {
    method,
    headers: forwardHeaders,
    body: bodyInit,
    signal: AbortSignal.timeout(60_000),
  });

  const responseHeaders = new Headers();
  const contentType = upstream.headers.get('content-type');
  if (contentType) responseHeaders.set('Content-Type', contentType);
  const cacheControl = upstream.headers.get('cache-control');
  if (cacheControl) responseHeaders.set('Cache-Control', cacheControl);

  return new Response(upstream.body, {
    status: upstream.status,
    headers: responseHeaders,
  });
});

aiRoutes.get('/deepseek/passport', async (c) => {
  const token = await fetchDeepSeekToken(c.get('session'));
  return okJson(c, { token });
});

aiRoutes.get('/deepseek/site', async (c) => {
  const token = c.req.header('x-deepseek-token');
  return okJson(c, await fetchDeepSeekSiteInfo(c.get('session'), token));
});

aiRoutes.get('/deepseek/conversations', async (c) => {
  const token = c.req.header('x-deepseek-token');
  const limit = Number.parseInt(c.req.query('limit') ?? '100', 10) || 100;
  return okJson(c, await listRawDeepSeekConversations(c.get('session'), limit, token));
});

aiRoutes.get('/deepseek/messages', async (c) => {
  const token = c.req.header('x-deepseek-token');
  const conversationId = c.req.query('conversationId')?.trim();
  if (!conversationId) throw new BadRequestError('缺少 conversationId 参数', 'bad_request');
  const limit = Number.parseInt(c.req.query('limit') ?? '20', 10) || 20;
  const lastId = c.req.query('lastId') ?? '';
  return okJson(
    c,
    await listRawDeepSeekMessages(c.get('session'), { conversationId, limit, lastId }, token),
  );
});

aiRoutes.post('/deepseek/conversations/:id/name', async (c) => {
  const token = c.req.header('x-deepseek-token');
  const conversationId = c.req.param('id')?.trim();
  if (!conversationId) throw new BadRequestError('缺少 conversationId', 'bad_request');
  const body = await c.req.json<{ name?: string }>();
  if (!body.name?.trim()) throw new BadRequestError('缺少 name 参数', 'bad_request');
  return okJson(
    c,
    await renameRawDeepSeekConversation(c.get('session'), { conversationId, name: body.name }, token),
  );
});

aiRoutes.post('/deepseek/chat-messages', async (c) => {
  const token = c.req.header('x-deepseek-token');
  const body = await c.req.json<{
    query?: string;
    conversationId?: string;
    parentMessageId?: string | null;
  }>();
  if (!body.query?.trim()) throw new BadRequestError('缺少 query 参数', 'bad_request');
  return streamDeepSeekChat(
    c.get('session'),
    {
      query: body.query,
      conversationId: body.conversationId,
      parentMessageId: body.parentMessageId,
    },
    token,
  );
});

aiRoutes.post('/deepseek/chat-messages/:taskId/stop', async (c) => {
  const token = c.req.header('x-deepseek-token');
  const taskId = c.req.param('taskId')?.trim();
  if (!taskId) throw new BadRequestError('缺少 taskId', 'bad_request');
  return okJson(c, await stopRawDeepSeekMessage(c.get('session'), taskId, token));
});
