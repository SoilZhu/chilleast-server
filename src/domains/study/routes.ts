import { Hono } from 'hono';
import type { Env } from '../../env';
import { BadRequestError, okJson } from '../../core/errors';
import { requireSession } from '../../core/middleware';
import { fetchHomeworkList, fetchNoticeDetail, fetchNoticeList, markNoticeRead } from './gateway';

export const studyRoutes = new Hono<{ Bindings: Env }>();
studyRoutes.use('*', requireSession);

studyRoutes.get('/homework', async (c) => {
  const session = c.get('session');
  const studentId = c.req.query('studentId') ?? session.identity.username;
  const list = await fetchHomeworkList(session, studentId);
  return okJson(c, list);
});

export const noticeRoutes = new Hono<{ Bindings: Env }>();
noticeRoutes.use('*', requireSession);

noticeRoutes.get('/', async (c) => {
  const session = c.get('session');
  const lastValue = c.req.query('lastValue');
  const yearParam = c.req.query('year');
  const year = yearParam ? Number.parseInt(yearParam, 10) : undefined;
  const result = await fetchNoticeList(session, { lastValue, year });
  return okJson(c, result);
});

noticeRoutes.get('/detail', async (c) => {
  const session = c.get('session');
  const uuid = c.req.query('uuid')?.trim();
  if (!uuid) {
    throw new BadRequestError('缺少 uuid 参数', 'bad_request');
  }
  const detail = await fetchNoticeDetail(session, uuid);
  return okJson(c, detail);
});

noticeRoutes.post('/read', async (c) => {
  const session = c.get('session');
  let body: { noticeId?: string };
  try {
    body = await c.req.json();
  } catch {
    throw new BadRequestError('请求体不是合法的 JSON', 'invalid_json');
  }
  if (!body.noticeId?.trim()) {
    throw new BadRequestError('缺少 noticeId 参数', 'bad_request');
  }
  await markNoticeRead(session, body.noticeId.trim());
  return okJson(c, { read: true });
});
