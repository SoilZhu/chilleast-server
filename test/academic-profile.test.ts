import { afterEach, describe, expect, it, vi } from 'vitest';
import { SessionContext, sealSessionContext } from '../src/core/session';
import { fetchStudentProfile } from '../src/domains/academic/gateway';
import type { Env } from '../src/env';
import app from '../src/index';
import { assertMatchesSchema, readFixtureJson } from './support/fixture-helper';

const testEnv: Env = {
  SERVICE_NAME: 'chilleast-server-test',
  SESSION_KEY: 'test-session-key-32-chars-minimum-length',
};

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

async function makeSealedToken(): Promise<string> {
  const session = new SessionContext({
    v: 1,
    issuedAt: Date.now(),
    identity: { username: '202400000001', realName: '张三' },
    cookies: [],
    ydjwxtToken: {
      token: 'cached-ydjwxt-token',
      expiresAt: Date.now() + 60 * 60 * 1000,
    },
  });
  return sealSessionContext(session, testEnv);
}

describe('Academic Student Profile (/api/academic/profile)', () => {
  it('fetchStudentProfile parses my.json matching expected-student-profile.json and schema', async () => {
    const rawFixture = readFixtureJson<Record<string, unknown>>('student-profile', 'my.json');
    const expected = readFixtureJson('student-profile', 'expected-student-profile.json');

    globalThis.fetch = vi.fn(async () => {
      return new Response(JSON.stringify(rawFixture), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const session = new SessionContext({
      v: 1,
      issuedAt: Date.now(),
      identity: { username: '202400000001', realName: '张三' },
      cookies: [],
      ydjwxtToken: {
        token: 'cached-ydjwxt-token',
        expiresAt: Date.now() + 60 * 60 * 1000,
      },
    });

    const profile = await fetchStudentProfile(session);
    expect(profile).toEqual(expected);
    assertMatchesSchema('student-profile', 'schema-student-profile.json', profile);
  });

  it('GET /api/academic/profile returns okJson envelope with student profile', async () => {
    const rawFixture = readFixtureJson<Record<string, unknown>>('student-profile', 'my.json');
    const expected = readFixtureJson('student-profile', 'expected-student-profile.json');

    globalThis.fetch = vi.fn(async () => {
      return new Response(JSON.stringify(rawFixture), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const token = await makeSealedToken();
    const res = await app.request(
      '/api/academic/profile',
      {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
      testEnv,
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; data: unknown };
    expect(body.ok).toBe(true);
    expect(body.data).toEqual(expected);
    assertMatchesSchema('student-profile', 'schema-student-profile.json', body.data);
  });
});
