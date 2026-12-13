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
      profile: result.identity,
    },
    { message: '登录成功' },
  );
});

authRoutes.get('/profile', requireSession, async (c) => {
  const session = c.get('session');
  return okJson(c, session.identity);
});

authRoutes.get('/avatar', requireSession, async (c) => {
  const session = c.get('session');
  const uid =
    session.identity.userId ||
    session.cookieJar.getCookieValue('UID', 'chaoxing.com') ||
    session.cookieJar.getCookieValue('_uid', 'chaoxing.com') ||
    '';
  if (!uid) return c.body(null, 404);

  const res = await session.http.get(`https://photo.chaoxing.com/p/${encodeURIComponent(uid)}_480`, {
    guard: (u) => u.protocol === 'https:' && !u.hostname.startsWith('passport') && !u.pathname.includes('/cas/login'),
  });
  const ct = res.headers.get('content-type') ?? '';
  if (res.statusCode !== 200 || !ct.toLowerCase().startsWith('image/') || res.rawBytes.length === 0) {
    return c.body(null, 404);
  }
  return new Response(res.rawBytes, {
    status: 200,
    headers: {
      'Content-Type': ct,
      'Cache-Control': 'private, max-age=3600',
    },
  });
});

authRoutes.post('/logout', async (c) => {
  c.header('X-Client-Session', '');
  return okJson(c, { loggedOut: true });
});
