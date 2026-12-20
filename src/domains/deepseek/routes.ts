import { Hono } from 'hono';
import type { Env } from '../../env';
import { BadRequestError, okJson } from '../../core/errors';
import { requireSession } from '../../core/middleware';
import {
  fetchDeepSeekSiteInfo,
  fetchDeepSeekToken,
  listDeepSeekConversations,
  listDeepSeekMessages,
  renameDeepSeekConversation,
  stopDeepSeekMessage,
  streamDeepSeekChat,
} from './gateway';

export const deepseekRoutes = new Hono<{ Bindings: Env }>();
deepseekRoutes.use('*', requireSession);

function readDeepSeekToken(headerVal?: string): string | undefined {
  const trimmed = headerVal?.trim();
  return trimmed ? trimmed : undefined;
}

deepseekRoutes.get('/token', async (c) => {
  const session = c.get('session');
  const token = await fetchDeepSeekToken(session);
  return okJson(c, { token });
});

deepseekRoutes.post('/token', async (c) => {
  const session = c.get('session');
  const token = await fetchDeepSeekToken(session);
  return okJson(c, { token });
});

deepseekRoutes.get('/site', async (c) => {
  const session = c.get('session');
  const token = readDeepSeekToken(c.req.header('X-DeepSeek-Token'));
  return okJson(c, await fetchDeepSeekSiteInfo(session, token));
});

deepseekRoutes.get('/conversations', async (c) => {
  const session = c.get('session');
  const token = readDeepSeekToken(c.req.header('X-DeepSeek-Token'));
  const limitParam = c.req.query('limit');
  const limit = limitParam ? Number.parseInt(limitParam, 10) : 100;
  if (Number.isNaN(limit) || limit < 1 || limit > 200) {
    throw new BadRequestError('limit 参数无效', 'bad_request');
  }
  return okJson(c, await listDeepSeekConversations(session, limit, token));
});

deepseekRoutes.get('/messages', async (c) => {
  const session = c.get('session');
  const token = readDeepSeekToken(c.req.header('X-DeepSeek-Token'));
  const conversationId = c.req.query('conversationId')?.trim() ?? c.req.query('conversation_id')?.trim();
  if (!conversationId) {
    throw new BadRequestError('缺少 conversationId 参数', 'bad_request');
  }
  const limitParam = c.req.query('limit');
  const limit = limitParam ? Number.parseInt(limitParam, 10) : 20;
  if (Number.isNaN(limit) || limit < 1 || limit > 100) {
    throw new BadRequestError('limit 参数无效', 'bad_request');
  }
  const lastId = c.req.query('lastId') ?? c.req.query('last_id') ?? '';
  return okJson(c, await listDeepSeekMessages(session, { conversationId, limit, lastId }, token));
});

deepseekRoutes.post('/conversations/:id/name', async (c) => {
  const session = c.get('session');
  const token = readDeepSeekToken(c.req.header('X-DeepSeek-Token'));
  const conversationId = c.req.param('id')?.trim();
  const body = await c.req.json<{ name?: string }>();
  const name = body.name?.trim();
  if (!conversationId || !name) {
    throw new BadRequestError('缺少会话 ID 或名称', 'bad_request');
  }
  return okJson(c, await renameDeepSeekConversation(session, { conversationId, name }, token));
});

deepseekRoutes.post('/chat-messages', async (c) => {
  const session = c.get('session');
  const token = readDeepSeekToken(c.req.header('X-DeepSeek-Token'));
  const body = await c.req.json<{
    query?: string;
    conversationId?: string;
    conversation_id?: string;
    parentMessageId?: string | null;
    parent_message_id?: string | null;
  }>();
  const query = body.query?.trim();
  if (!query) {
    throw new BadRequestError('缺少 query 参数', 'bad_request');
  }
  return streamDeepSeekChat(
    session,
    {
      query,
      conversationId: body.conversationId ?? body.conversation_id ?? '',
      parentMessageId: body.parentMessageId ?? body.parent_message_id ?? null,
    },
    token,
  );
});

deepseekRoutes.post('/chat-messages/:taskId/stop', async (c) => {
  const session = c.get('session');
  const token = readDeepSeekToken(c.req.header('X-DeepSeek-Token'));
  const taskId = c.req.param('taskId')?.trim();
  if (!taskId) {
    throw new BadRequestError('缺少 taskId 参数', 'bad_request');
  }
  await stopDeepSeekMessage(session, taskId, token);
  return okJson(c, { stopped: true });
});
