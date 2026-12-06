import { Hono } from 'hono';
import type { Env } from '../../env';
import { BadRequestError, okJson } from '../../core/errors';
import { requireSession } from '../../core/middleware';
import { SessionContext, sealSessionContext } from '../../core/session';
import { loginWithCredentials } from './gateway';

export const authRoutes = new Hono<{ Bindings: Env }>();

authRoutes.post('/login', async (c) => {
  let body: { oaId?: string; username?: string; oaKey?: string; password?: string };
  try {
    body = await c.req.json();
  } catch {
    throw new BadRequestError('请求体不是合法的 JSON', 'invalid_json');
  }

  const username = (body.oaId ?? body.username ?? '').trim();
  const password = body.oaKey ?? body.password ?? '';
  if (!username || !password) {
    throw new BadRequestError('账号和密码不能为空', 'missing_credentials');
  }

  const result = await loginWithCredentials(username, password);
  const sessionCtx = new SessionContext({
    v: 1,
    identity: result.identity,
    cookies: result.cookieJar.toJSON(),
    issuedAt: Date.now(),
  });
  const token = await sealSessionContext(sessionCtx, c.env);
  c.header('X-Client-Session', token);

  return okJson(
    c,
    {
      student: result.identity,
    },
    { message: '登录成功' },
  );
});

authRoutes.get('/profile', requireSession, async (c) => {
  const session = c.get('session');
  return okJson(c, session.identity);
});

authRoutes.post('/logout', async (c) => {
  c.header('X-Client-Session', '');
  return okJson(c, { loggedOut: true });
});
