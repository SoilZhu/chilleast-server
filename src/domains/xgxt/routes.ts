import { Hono } from 'hono';
import type { Env } from '../../env';
import { BadRequestError, okJson } from '../../core/errors';
import { requireSession } from '../../core/middleware';
import {
  calculateLeaveDuration,
  deleteLeave,
  fetchLeaveDetail,
  fetchLeaveList,
  fetchLeaveTypes,
  fetchQuestionnaireDetail,
  fetchQuestionnaires,
  submitLeave,
  submitQuestionnaire,
} from './gateway';

export const xgxtRoutes = new Hono<{ Bindings: Env }>();
xgxtRoutes.use('*', requireSession);

xgxtRoutes.get('/leave', async (c) => {
  const id = c.req.query('id')?.trim();
  if (id) return okJson(c, await fetchLeaveDetail(c.get('session'), id));
  return okJson(c, await fetchLeaveList(c.get('session')));
});

xgxtRoutes.get('/leave/types', async (c) => okJson(c, await fetchLeaveTypes(c.get('session'))));

xgxtRoutes.get('/leave/duration', async (c) => {
  const start = c.req.query('start')?.trim();
  const end = c.req.query('end')?.trim();
  if (!start || !end) throw new BadRequestError('缺少 start 或 end 参数', 'bad_request');
  return okJson(c, await calculateLeaveDuration(c.get('session'), start, end));
});

xgxtRoutes.post('/leave', async (c) => {
  const body = await c.req.json<{
    fields?: Record<string, string>;
    attachmentBase64?: string;
    attachmentFilename?: string;
  }>();
  if (!body.fields) throw new BadRequestError('缺少 fields 参数', 'bad_request');
  return okJson(
    c,
    await submitLeave(
      c.get('session'),
      body.fields,
      body.attachmentBase64
        ? { base64: body.attachmentBase64, filename: body.attachmentFilename }
        : undefined,
    ),
  );
});

xgxtRoutes.post('/leave/delete', async (c) => {
  const body = await c.req.json<{ id?: string }>();
  if (!body.id) throw new BadRequestError('缺少 id 参数', 'bad_request');
  return okJson(c, await deleteLeave(c.get('session'), body.id));
});

xgxtRoutes.get('/questionnaires', async (c) =>
  okJson(c, await fetchQuestionnaires(c.get('session'))),
);

xgxtRoutes.get('/questionnaires/detail', async (c) => {
  const id = c.req.query('id')?.trim();
  if (!id) throw new BadRequestError('缺少 id 参数', 'bad_request');
  return okJson(c, await fetchQuestionnaireDetail(c.get('session'), id));
});

xgxtRoutes.post('/questionnaires/submit', async (c) => {
  const body = await c.req.json<{ answers?: Record<string, unknown>; ks_jgdm?: string }>();
  if (!body.answers) throw new BadRequestError('缺少 answers 参数', 'bad_request');
  return okJson(c, await submitQuestionnaire(c.get('session'), body.answers, body.ks_jgdm ?? ''));
});
