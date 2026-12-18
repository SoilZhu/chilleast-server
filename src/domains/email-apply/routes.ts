import { Hono } from 'hono';
import type { Env } from '../../env';
import { BadRequestError, okJson } from '../../core/errors';
import { requireSession } from '../../core/middleware';
import {
  type EmailApplyFormState,
  loadEmailApplyFormState,
  submitEmailApplication,
} from './gateway';

export const emailApplyRoutes = new Hono<{ Bindings: Env }>();
emailApplyRoutes.use('*', requireSession);

emailApplyRoutes.get('/form', async (c) => {
  const session = c.get('session');
  const forceRefresh = c.req.query('forceRefresh') === 'true';
  return okJson(c, await loadEmailApplyFormState(session, forceRefresh));
});

emailApplyRoutes.post('/submit', async (c) => {
  const session = c.get('session');
  const body = await c.req.json<{
    formState?: EmailApplyFormState;
    accountPrefix?: string;
    password?: string;
    purposeName?: string;
  }>();

  if (!body.accountPrefix?.trim()) {
    throw new BadRequestError('缺少 accountPrefix 参数', 'bad_request');
  }
  if (!body.password) {
    throw new BadRequestError('缺少 password 参数', 'bad_request');
  }

  return okJson(
    c,
    await submitEmailApplication(session, {
      formState: body.formState,
      accountPrefix: body.accountPrefix,
      password: body.password,
      purposeName: body.purposeName ?? 'personal',
    }),
  );
});
