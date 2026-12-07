import { describe, expect, it } from 'vitest';
import app from '../src/index';
import { SessionContext, getSessionSecret, sealSessionContext } from '../src/core/session';
import { decodeCimsUri, parsePortalIdentity } from '../src/domains/auth/cims';
import type { Env } from '../src/env';

const testEnv: Env = {
  SERVICE_NAME: 'chilleast-server-test',
  SESSION_KEY: 'test-session-key-32-chars-minimum-length',
};

describe('Auth & Health routes', () => {
  it('GET /health and /api/health return standard ok envelope', async () => {
    const r1 = await app.request('/health', {}, testEnv);
    expect(r1.status).toBe(200);
    expect(await r1.json()).toEqual({
      ok: true,
      data: { status: 'ok', service: 'chilleast-server-test' },
    });

    const r2 = await app.request('/api/health', {}, testEnv);
    expect(r2.status).toBe(200);
    const body2 = (await r2.json()) as { ok: boolean; data: { sessionKeyConfigured: boolean } };
    expect(body2.ok).toBe(true);
    expect(body2.data.sessionKeyConfigured).toBe(true);
  });

  it('getSessionSecret throws when SESSION_KEY is missing or too short', () => {
    expect(() => getSessionSecret({})).toThrow('SESSION_KEY');
    expect(() => getSessionSecret({ SESSION_KEY: 'too-short' })).toThrow('SESSION_KEY');
    expect(getSessionSecret(testEnv)).toBe(testEnv.SESSION_KEY);
  });

  it('POST /api/auth/login validates json and credentials', async () => {
    const badJson = await app.request(
      '/api/auth/login',
      { method: 'POST', body: '{bad' },
      testEnv,
    );
    expect(badJson.status).toBe(400);
    expect(((await badJson.json()) as { error: { code: string } }).error.code).toBe('invalid_json');

    const missing = await app.request(
      '/api/auth/login',
      { method: 'POST', body: JSON.stringify({ oaId: '' }) },
      testEnv,
    );
    expect(missing.status).toBe(400);
    expect(((await missing.json()) as { error: { code: string } }).error.code).toBe(
      'missing_credentials',
    );
  });

  it('GET /api/auth/profile rejects missing token and accepts valid sealed session', async () => {
    const unauth = await app.request('/api/auth/profile', {}, testEnv);
    expect(unauth.status).toBe(401);

    const session = new SessionContext({
      v: 1,
      identity: { username: '20230001', realName: '张三' },
      cookies: [],
      issuedAt: Date.now(),
    });
    const token = await sealSessionContext(session, testEnv);

    const authed = await app.request(
      '/api/auth/profile',
      { headers: { 'X-Client-Session': token } },
      testEnv,
    );
    expect(authed.status).toBe(200);
    expect(await authed.json()).toEqual({
      ok: true,
      data: { username: '20230001', realName: '张三' },
    });
  });

  it('parsePortalIdentity and decodeCimsUri match core behavior', () => {
    expect(decodeCimsUri('abc%3D%2B%2F%20def')).toBe('abc%3D%2B%2F def');
    const html = `<html><body><div class="infoTxt"><em>李四</em> 学号：20230002</div></body></html>`;
    expect(parsePortalIdentity(html)).toEqual({ username: '20230002', realName: '李四' });
    const loginHtml = `<html><body><input type="password"><div class="infoTxt"><em>李四</em> 学号：20230002</div></body></html>`;
    expect(parsePortalIdentity(loginHtml)).toBeNull();
  });
});
