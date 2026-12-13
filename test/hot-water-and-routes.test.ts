import { afterEach, describe, expect, it, vi } from 'vitest';
import { CampusError } from '../src/core/errors';
import { SessionContext, sealSessionContext } from '../src/core/session';
import {
  parseHotWaterEndUseResponse,
  parseHotWaterOpenValveResponse,
  parseHotWaterRecordsResponse,
} from '../src/domains/campus/hot-water';
import app from '../src/index';
import type { Env } from '../src/env';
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

async function makeSealedToken(stateOverrides: Record<string, unknown> = {}): Promise<string> {
  const session = new SessionContext({
    v: 1,
    issuedAt: Date.now(),
    identity: { username: '20230001', realName: '张三' },
    cookies: [
      { name: 'JSESSIONID', value: 'seat-session', domain: 'office.chaoxing.com', path: '/', hostOnly: true },
      { name: 'ASP.NET_SessionId', value: 'sun-session', domain: 'sun.hunau.edu.cn', path: '/', hostOnly: true },
    ],
    finServ: { openid: 'test-openid' },
    ...stateOverrides,
  });
  return sealSessionContext(session, testEnv);
}

describe('Hot Water parsers (fixture & schema parity)', () => {
  it('hot-water/open-valve-ok.json matches expected-valve-ok.json and schema-valve-ok.json', () => {
    const raw = readFixtureJson<Record<string, unknown>>('hot-water', 'open-valve-ok.json');
    const parsed = parseHotWaterOpenValveResponse(raw, '104121');
    const expected = readFixtureJson('hot-water', 'expected-valve-ok.json');
    expect(parsed).toEqual(expected);
    assertMatchesSchema('hot-water', 'schema-valve-ok.json', parsed);
  });

  it('hot-water/open-valve-busy.json and open-valve-offline.json map error codes', () => {
    const busyRaw = readFixtureJson<Record<string, unknown>>('hot-water', 'open-valve-busy.json');
    try {
      parseHotWaterOpenValveResponse(busyRaw, '104121');
      expect.fail('Expected busy error');
    } catch (err) {
      expect(err).toBeInstanceOf(CampusError);
      expect((err as CampusError).code).toBe('busy');
    }

    const offlineRaw = readFixtureJson<Record<string, unknown>>(
      'hot-water',
      'open-valve-offline.json',
    );
    try {
      parseHotWaterOpenValveResponse(offlineRaw, '104121');
      expect.fail('Expected offline error');
    } catch (err) {
      expect(err).toBeInstanceOf(CampusError);
      expect((err as CampusError).code).toBe('offline');
    }
  });

  it('hot-water/records.json matches expected-records.json and schema-records.json', () => {
    const raw = readFixtureJson<Record<string, unknown>>('hot-water', 'records.json');
    const parsed = parseHotWaterRecordsResponse(raw);
    const expected = readFixtureJson('hot-water', 'expected-records.json');
    expect(parsed).toEqual(expected);
    assertMatchesSchema('hot-water', 'schema-records.json', parsed);
  });

  it('parseHotWaterEndUseResponse succeeds on SUCCESS and throws on failure', () => {
    expect(() =>
      parseHotWaterEndUseResponse({
        success: true,
        resultData: { returncode: 'SUCCESS' },
      }),
    ).not.toThrow();

    expect(() =>
      parseHotWaterEndUseResponse({
        success: true,
        resultData: { returncode: 'FAIL', returnmsg: '结算失败' },
      }),
    ).toThrow('结算失败');
  });
});

describe('Core 0.2.2 routes (library, sunshine, hot-water)', () => {
  it('GET /api/library/reserve-history returns cursor-paginated history', async () => {
    const token = await makeSealedToken();
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      expect(url).toContain('https://office.chaoxing.com/data/apps/seat/reservelist');
      expect(url).toContain('indexId=10');
      expect(url).toContain('pageSize=5');
      expect(url).toContain('type=-1');
      return new Response(
        JSON.stringify({
          success: true,
          data: {
            reserveList: [
              {
                id: 9,
                roomId: 101,
                deptId: 1,
                seatNum: '012',
                startTime: 1700000000000,
                endTime: 1700003600000,
                learnDuration: 3600000,
                status: 2,
                firstLevelName: '主馆',
                secondLevelName: '三楼',
                thirdLevelName: '东区',
                today: '2026-12-13',
                type: 1,
              },
            ],
            exitNextPage: true,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    const res = await app.request(
      '/api/library/reserve-history?indexId=10&pageSize=5&type=-1',
      { headers: { Authorization: `Bearer ${token}` } },
      testEnv,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      data: { reserveList: Array<{ id: number; seatNum: string }>; exitNextPage: boolean };
    };
    expect(body.ok).toBe(true);
    expect(body.data.exitNextPage).toBe(true);
    expect(body.data.reserveList).toHaveLength(1);
    expect(body.data.reserveList[0]?.id).toBe(9);
  });

  it('GET /api/campus/sunshine/completed-letters returns paginated SunshineLetterPage', async () => {
    const token = await makeSealedToken();
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      expect(url).toContain('https://sun.hunau.edu.cn/AJAX/form.ashx?AFlag=SuggestList');
      expect(url).toContain('pageSize=10');
      expect(url).toContain('pageIndex=2');
      return new Response(
        JSON.stringify({
          total: 25,
          rows: [
            {
              ID: '101',
              Title: '宿舍热水报修',
              CirDepName: '后勤处',
              bTypeName: '建议',
              AddTime: '2026-12-10 12:00:00',
              Status: '已办结',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    const res = await app.request(
      '/api/campus/sunshine/completed-letters?pageIndex=2&pageSize=10',
      { headers: { Authorization: `Bearer ${token}` } },
      testEnv,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      data: { total: number; pageIndex: number; pageSize: number; items: Array<{ id: string }> };
    };
    expect(body.ok).toBe(true);
    expect(body.data.total).toBe(25);
    expect(body.data.pageIndex).toBe(2);
    expect(body.data.pageSize).toBe(10);
    expect(body.data.items[0]?.id).toBe('101');
  });

  it('GET /api/campus/sunshine/my-tickets fetches identity cardCode and returns tickets', async () => {
    const token = await makeSealedToken();
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/form.aspx?type=2')) {
        return new Response(
          '<input id="h_CardCode" value="20230001" /><input id="UserName" value="张三" />',
          { status: 200 },
        );
      }
      expect(url).toContain('/AJAX/index.ashx?AFlag=MySuggestion');
      expect(String(init?.body ?? '')).toContain('cardcode=20230001');
      return new Response(
        JSON.stringify({
          rows: [
            {
              ID: '55',
              Title: '图书馆空调建议',
              LinkName: '张三',
              DepName: '图书馆',
              CirDepName: '后勤处',
              Status: '办理中',
              Content: '三楼温度偏高',
              Remark: '',
              bTypeName: '建议',
            },
          ],
        }),
        { status: 200 },
      );
    }) as typeof fetch;

    const res = await app.request(
      '/api/campus/sunshine/my-tickets',
      { headers: { Authorization: `Bearer ${token}` } },
      testEnv,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      data: Array<{ id: string; submitter: string; rawSubmitter: string }>;
    };
    expect(body.ok).toBe(true);
    expect(body.data).toHaveLength(1);
    expect(body.data[0]?.id).toBe('55');
    expect(body.data[0]?.submitter).toBe('张');
    expect(body.data[0]?.rawSubmitter).toBe('张三');
  });

  it('POST /api/campus/hot-water/start, /stop, and GET /records proxy fin-serv', async () => {
    const token = await makeSealedToken();
    const okFixture = readFixtureJson<Record<string, unknown>>('hot-water', 'open-valve-ok.json');
    const recordsFixture = readFixtureJson<Record<string, unknown>>('hot-water', 'records.json');

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const bodyStr = String(init?.body ?? '');
      expect(bodyStr).toContain('openid=test-openid');

      if (url.endsWith('/boiling/termcodeOpenValve')) {
        expect(bodyStr).toContain('poscode=104121');
        return new Response(JSON.stringify(okFixture), { status: 200 });
      }
      if (url.endsWith('/boiling/endUse')) {
        expect(bodyStr).toContain('poscode=104121');
        return new Response(
          JSON.stringify({ success: true, resultData: { returncode: 'SUCCESS' } }),
          { status: 200 },
        );
      }
      if (url.endsWith('/bathroom/getUseWaterRecord')) {
        return new Response(JSON.stringify(recordsFixture), { status: 200 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as typeof fetch;

    const startRes = await app.request(
      '/api/campus/hot-water/start',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ poscode: '104121' }),
      },
      testEnv,
    );
    expect(startRes.status).toBe(200);
    expect((await startRes.json()) as { data: unknown }).toEqual({
      ok: true,
      data: { poscode: '104121', posname: '10栋412室' },
    });

    const stopRes = await app.request(
      '/api/campus/hot-water/stop',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ poscode: '104121' }),
      },
      testEnv,
    );
    expect(stopRes.status).toBe(200);
    expect(await stopRes.json()).toEqual({ ok: true, data: { success: true } });

    const recordsRes = await app.request(
      '/api/campus/hot-water/records',
      { headers: { Authorization: `Bearer ${token}` } },
      testEnv,
    );
    expect(recordsRes.status).toBe(200);
    const recordsBody = (await recordsRes.json()) as { ok: boolean; data: unknown[] };
    expect(recordsBody.ok).toBe(true);
    expect(recordsBody.data).toHaveLength(2);
  });
});
