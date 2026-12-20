import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type { Env } from './env';
import { CampusError, errorJson, okJson } from './core/errors';
import { academicRoutes } from './domains/academic/routes';
import { aiRoutes } from './domains/ai/routes';
import { authRoutes } from './domains/auth/routes';
import { campusBusRoutes } from './domains/campus-bus/routes';
import { campusRoutes, electricityRoutes, hotWaterRoutes } from './domains/campus/routes';
import { cloudiskRoutes } from './domains/cloudisk/routes';
import { deepseekRoutes } from './domains/deepseek/routes';
import { ehallRoutes } from './domains/ehall/routes';
import { emailApplyRoutes } from './domains/email-apply/routes';
import { jwxtRoutes } from './domains/jwxt/routes';
import { libraryRoutes } from './domains/library/routes';
import { repairRoutes, sunshineRoutes } from './domains/services/routes';
import { noticeRoutes, studyRoutes } from './domains/study/routes';
import { xgxtRoutes } from './domains/xgxt/routes';

const app = new Hono<{ Bindings: Env }>();

app.use(
  '*',
  cors({
    origin: '*',
    allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization', 'X-Client-Session', 'X-DeepSeek-Token'],
    exposeHeaders: ['X-Client-Session'],
  }),
);

app.onError((err, c) => {
  if (err instanceof CampusError) {
    return errorJson(c, err.status, err.code, err.message);
  }
  const message = err instanceof Error ? err.message : 'Internal server error';
  return errorJson(c, 500, 'internal_error', message);
});

app.notFound((c) => errorJson(c, 404, 'not_found', `Route not found: ${c.req.path}`));

app.get('/health', (c) =>
  okJson(c, {
    status: 'ok',
    service: c.env.SERVICE_NAME ?? 'chilleast_server',
  }),
);

for (const path of ['/api/health', '/api', '/api/']) {
  app.get(path, (c) =>
    okJson(c, {
      status: 'ok',
      service: c.env.SERVICE_NAME ?? 'chilleast_server',
      version: '1.0.0',
      stateless: true,
      sessionKeyConfigured: Boolean(c.env.SESSION_KEY && c.env.SESSION_KEY.length >= 32),
    }),
  );
}

app.route('/api/auth', authRoutes);
app.route('/api/academic', academicRoutes);
app.route('/api/jwxt', jwxtRoutes);
app.route('/api/study', studyRoutes);
app.route('/api/study/cloudisk', cloudiskRoutes);
app.route('/api/cloudisk', cloudiskRoutes);
app.route('/api/campus/notices', noticeRoutes);
app.route('/api/library', libraryRoutes);
app.route('/api/campus/electricity', electricityRoutes);
app.route('/api/v1/electricity', electricityRoutes);
app.route('/api/campus/hot-water', hotWaterRoutes);
app.route('/api/campus/bus', campusBusRoutes);
app.route('/api/bus', campusBusRoutes);
app.route('/api/campus/sunshine', sunshineRoutes);
app.route('/api/sunshine', sunshineRoutes);
app.route('/api/campus/repair', repairRoutes);
app.route('/api/repair', repairRoutes);
app.route('/api/campus/email-apply', emailApplyRoutes);
app.route('/api/email-apply', emailApplyRoutes);
app.route('/api/campus', campusRoutes);
app.route('/api/ehall', ehallRoutes);
app.route('/api/xgxt', xgxtRoutes);
app.route('/api/ai', aiRoutes);
app.route('/api/deepseek', deepseekRoutes);

export default app;
