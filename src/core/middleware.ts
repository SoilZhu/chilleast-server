import { createMiddleware } from 'hono/factory';
import type { Env } from '../env';
import { loadSessionFromRequest, sealSessionContext, type SessionContext } from '../core/session';

declare module 'hono' {
  interface ContextVariableMap {
    session: SessionContext;
  }
}

export const requireSession = createMiddleware<{ Bindings: Env }>(async (c, next) => {
  const session = await loadSessionFromRequest(c);
  c.set('session', session);
  await next();
  if (session.isDirty) {
    const updated = await sealSessionContext(session, c.env);
    c.header('X-Client-Session', updated);
  }
});
