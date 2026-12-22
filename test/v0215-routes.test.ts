import { afterEach, describe, expect, it, vi } from 'vitest';
import app from '../src/index';
import { CampusCookieJar } from '../src/core/cookie-jar';
import { sealAesGcm } from '../src/core/crypto';
import type { SessionState } from '../src/core/session';
import { WEBVPN_TICKET_COOKIE } from '../src/core/webvpn';
import type { Env } from '../src/env';

const TEST_ENV: Env = {
  SESSION_KEY: 'test-session-secret-key-at-least-32-chars!!',
  SERVICE_NAME: 'chilleast-server-test',
};

async function makeSessionToken(options?: {
  cookies?: Array<{ domain: string; name: string; value: string }>;
}): Promise<string> {
  const jar = new CampusCookieJar();
  for (const c of options?.cookies ?? []) {
    jar.absorbSetCookieHeaders([`${c.name}=${c.value}; Path=/`], new URL(`https://${c.domain}/`));
  }
  const state: SessionState = {
    v: 1,
    identity: { username: '202400000001', realName: '张三', userId: 'u-1' },
    cookies: jar.toJSON(),
    issuedAt: Date.now(),
  };
  return sealAesGcm(JSON.stringify(state), TEST_ENV.SESSION_KEY!);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('v0.2.15 route integration & regression tests', () => {
  it('enforces session auth on protected new routes', async () => {
    for (const path of [
      '/api/academic/student-profile',
      '/api/ehall/index-count',
      '/api/jwxt/grades',
      '/api/ai/deepseek/conversations',
    ]) {
      const res = await app.request(path, {}, TEST_ENV);
      expect(res.status, path).toBe(401);
    }
  });

  it('serves /api/campus/bus/live without auth', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: {
            gps_data: [
              { bus_id: 2, lat: 28.18, lng: 113.08, status: 1, age: 1.2, stale: false },
            ],
            offline_buses: [4],
            service_time: { start: '07:00', end: '21:30' },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const res = await app.request('/api/campus/bus/live', {}, TEST_ENV);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; data: { rawPoints: unknown[]; offlineBusIds: number[] } };
    expect(body.ok).toBe(true);
    expect(body.data.rawPoints).toHaveLength(1);
    expect(body.data.offlineBusIds).toEqual([4]);
  });

  it('passes single-object array to getDetailFormConfig in /api/ehall/orders/detail', async () => {
    const token = await makeSessionToken();
    const rpcCalls: Array<{ method: string; params: unknown }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      const payload = JSON.parse(String(init?.body ?? '{}')) as { method: string; params: unknown };
      rpcCalls.push(payload);
      if (payload.method === '/v2/login/isAuthenticated') {
        return new Response(JSON.stringify({ result: { id: 'u1', display_name: '张三' } }), { status: 200 });
      }
      if (payload.method === '/v2/workorder/data/getById') {
        return new Response(
          JSON.stringify({
            result: {
              id: 'ord-1',
              code: 'WO-001',
              service_catalog: { id: 'cat-1', display_name: '邮箱申请' },
            },
          }),
          { status: 200 },
        );
      }
      if (payload.method === '/v2/workorder/orderConfig/getNodeByOrder') {
        return new Response(JSON.stringify({ result: 'node-1' }), { status: 200 });
      }
      if (payload.method === '/v2/workorder/view/form/getDetailFormConfig') {
        return new Response(
          JSON.stringify({
            result: [{ constructData: JSON.stringify({ components: [{ name: 'xm', display_name: '姓名', editor: 'text' }] }) }],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ result: [] }), { status: 200 });
    });

    const res = await app.request(
      '/api/ehall/orders/detail?orderId=ord-1&orderType=type-1',
      { headers: { 'X-Client-Session': token } },
      TEST_ENV,
    );
    expect(res.status).toBe(200);
    const detailCall = rpcCalls.find((c) => c.method === '/v2/workorder/view/form/getDetailFormConfig');
    expect(detailCall?.params).toEqual([
      { id: 'ord-1', type: { id: 'type-1' }, service_catalog: 'cat-1' },
    ]);
    const body = (await res.json()) as { ok: boolean; data: { components: Array<{ name: string }> } };
    expect(body.data.components[0]?.name).toBe('xm');
  });

  it('loads dynamic form with create_user:null, relationship prefill, CI labels, lookups, and init rule', async () => {
    const token = await makeSessionToken();
    let capturedFormCall: unknown = null;
    let initRuleCalled = false;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      const payload = JSON.parse(String(init?.body ?? '{}')) as { method: string; params: unknown };
      switch (payload.method) {
        case '/v2/login/isAuthenticated':
          return new Response(
            JSON.stringify({
              result: { id: 'u1', display_name: '张三', department: { id: 'd1', display_name: '信息学院' } },
            }),
            { status: 200 },
          );
        case '/v2/workorder/serviceitem/card/havePower':
          return new Response(JSON.stringify({ result: true }), { status: 200 });
        case '/v2/workorder/orderConfig/getNodeByServiceCatalog':
          return new Response(JSON.stringify({ result: 'node-1' }), { status: 200 });
        case '/v2/cmdb/ci/id':
          return new Response(JSON.stringify({ result: 'rec-1' }), { status: 200 });
        case '/v2/workorder/view/form/getNotRelationOrderForm':
          capturedFormCall = payload.params;
          return new Response(
            JSON.stringify({
              result: [
                {
                  widgetId: 'form-1',
                  ci_type: { id: 'ci-1' },
                  constructData: JSON.stringify({
                    components: [
                      { name: 'apply_user', editor: 'applyuser' },
                      { name: 'xy', editor: 'referencetree', reference: 'dept-ci-type' },
                      { name: 'purpose', editor: 'lookup', reference_type: 'lk-1' },
                    ],
                    relationship: {
                      apply_user: { xy: 'department' },
                    },
                  }),
                },
              ],
            }),
            { status: 200 },
          );
        case '/v2/workorder/action/list':
          return new Response(
            JSON.stringify({ result: [{ id: 'act-submit', display_name: '提交', name: 'submit' }] }),
            { status: 200 },
          );
        case '/v2/workorder/formRule/getTriggerList':
          return new Response(JSON.stringify({ result: [{ type: 'init' }] }), { status: 200 });
        case '/v2/cmdb/meta/lookup/page':
          return new Response(
            JSON.stringify({ result: { data: [{ id: 'opt-1', name: 'personal', display_name: '个人' }] } }),
            { status: 200 },
          );
        case '/v2/workorder/formRule/execute':
          initRuleCalled = true;
          return new Response(JSON.stringify({ result: { values: { initialized: true } } }), { status: 200 });
        default:
          return new Response(JSON.stringify({ result: [] }), { status: 200 });
      }
    });

    const res = await app.request(
      '/api/ehall/services/cat-1/form',
      { headers: { 'X-Client-Session': token } },
      TEST_ENV,
    );
    expect(res.status).toBe(200);
    expect(initRuleCalled).toBe(true);
    expect(capturedFormCall).toEqual([
      'cat-1',
      'apply',
      { create_user: null, id: 'rec-1', service_catalog: 'cat-1' },
    ]);
    const body = (await res.json()) as {
      ok: boolean;
      data: {
        submitActionId: string;
        values: Record<string, unknown>;
        resolvedLabels: Record<string, string>;
        lookups: Record<string, unknown[]>;
      };
    };
    expect(body.data.submitActionId).toBe('act-submit');
    expect(body.data.values.xy).toBe('d1');
    expect(body.data.values.initialized).toBe(true);
    expect(body.data.resolvedLabels.xy).toBe('信息学院');
    expect(body.data.lookups['lk-1']).toHaveLength(1);
  });

  it('paginates repair references across multiple pages and deduplicates', async () => {
    const token = await makeSessionToken({
      cookies: [{ domain: 'bxpt.hunau.edu.cn', name: 'JSESSIONID', value: 'repair-sid' }],
    });
    const requestedPages: number[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      const payload = JSON.parse(String(init?.body ?? '{}')) as {
        params: [string, { pageIndex: number }];
      };
      const pageIndex = payload.params[1].pageIndex;
      requestedPages.push(pageIndex);
      if (pageIndex === 1) {
        return new Response(
          JSON.stringify({
            result: {
              totalPage: 2,
              data: [
                { id: '1', display_name: 'A楼' },
                { id: '2', display_name: 'B楼' },
              ],
            },
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          result: {
            totalPage: 2,
            data: [
              { id: '2', display_name: 'B楼' },
              { id: '3', display_name: 'C楼' },
            ],
          },
        }),
        { status: 200 },
      );
    });

    const res = await app.request(
      '/api/campus/repair/references?type=building',
      { headers: { 'X-Client-Session': token } },
      TEST_ENV,
    );
    expect(res.status).toBe(200);
    expect(requestedPages).toEqual([1, 2]);
    const body = (await res.json()) as { data: Array<{ id: string }> };
    expect(body.data.map((i) => i.id)).toEqual(['1', '2', '3']);
  });

  it('maps camelCase JWXT matrix filter fields to form keys', async () => {
    const token = await makeSessionToken({
      cookies: [{ domain: 'jwxt.hunau.edu.cn', name: 'JSESSIONID', value: 'jwxt-sid' }],
    });
    let sentBody = '';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      sentBody = String(init?.body ?? '');
      return new Response('<table id="timetable"></table>', { status: 200 });
    });

    const res = await app.request(
      '/api/jwxt/matrix/class',
      {
        method: 'POST',
        headers: { 'X-Client-Session': token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ semester: '2026-2027-1', departmentId: '01', majorId: '0101' }),
      },
      TEST_ENV,
    );
    expect(res.status).toBe(200);
    expect(sentBody).toContain('xnxqh=2026-2027-1');
    expect(sentBody).toContain('skyx=01');
    expect(sentBody).toContain('skzy=0101');
  });

  it('surfaces upstream 401/500 errors on DeepSeek list endpoints and falls back on 483', async () => {
    const token = await makeSessionToken();
    const fetchMock = vi.spyOn(globalThis, 'fetch');

    // 1. Passport 483 -> ensureWebVpnSession -> WebVPN fallback succeeds
    fetchMock.mockResolvedValueOnce(new Response('blocked', { status: 483 }));
    fetchMock.mockResolvedValueOnce(
      new Response('ok', {
        status: 200,
        headers: { 'Set-Cookie': `${WEBVPN_TICKET_COOKIE}=vpn-ticket; Path=/` },
      }),
    );
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ access_token: 'ds-tok' }), { status: 200 }),
    );
    const passRes = await app.request(
      '/api/ai/deepseek/passport',
      { headers: { 'X-Client-Session': token } },
      TEST_ENV,
    );
    expect(passRes.status).toBe(200);
    const passBody = (await passRes.json()) as { data: { token: string } };
    expect(passBody.data.token).toBe('ds-tok');
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain('webvpn.hunau.edu.cn/login');
    expect(String(fetchMock.mock.calls[2]?.[0])).toContain('webvpn.hunau.edu.cn/https/');

    // 2. Upstream 401 on conversations returns 502 instead of empty array
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ code: 'unauthorized' }), { status: 401 }));
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ data: [] }), { status: 200 }));
    const convRes = await app.request(
      '/api/ai/deepseek/conversations',
      { headers: { 'X-Client-Session': token, 'X-DeepSeek-Token': 'ds-tok' } },
      TEST_ENV,
    );
    expect(convRes.status).toBe(502);
  });

  it('falls back to WebVPN on HTTP 483 during DeepSeek chat streaming', async () => {
    const token = await makeSessionToken();
    const fetchMock = vi.spyOn(globalThis, 'fetch');

    fetchMock.mockResolvedValueOnce(new Response('blocked', { status: 483 }));
    fetchMock.mockResolvedValueOnce(
      new Response('ok', {
        status: 200,
        headers: { 'Set-Cookie': `${WEBVPN_TICKET_COOKIE}=vpn-ticket; Path=/` },
      }),
    );
    fetchMock.mockResolvedValueOnce(
      new Response('data: {"event":"message","answer":"你好"}\n\n', {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
      }),
    );

    const res = await app.request(
      '/api/deepseek/chat-messages',
      {
        method: 'POST',
        headers: {
          'X-Client-Session': token,
          'X-DeepSeek-Token': 'ds-tok',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ query: '你好' }),
      },
      TEST_ENV,
    );

    expect(res.status).toBe(200);
    expect(await res.text()).toContain('"answer":"你好"');
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain('webvpn.hunau.edu.cn/login');
    expect(String(fetchMock.mock.calls[2]?.[0])).toContain('webvpn.hunau.edu.cn/https/');
    const retryHeaders = new Headers(fetchMock.mock.calls[2]?.[1]?.headers);
    expect(retryHeaders.get('Origin')).toBe('https://webvpn.hunau.edu.cn');
    expect(retryHeaders.get('Referer')).toContain('webvpn.hunau.edu.cn/https/');
    expect(retryHeaders.get('Cookie')).toContain(`${WEBVPN_TICKET_COOKIE}=vpn-ticket`);
  });

  it('falls back to WebVPN on network error during DeepSeek chat streaming', async () => {
    const token = await makeSessionToken();
    const fetchMock = vi.spyOn(globalThis, 'fetch');

    fetchMock.mockRejectedValueOnce(new TypeError('network down'));
    fetchMock.mockResolvedValueOnce(
      new Response('ok', {
        status: 200,
        headers: { 'Set-Cookie': `${WEBVPN_TICKET_COOKIE}=vpn-ticket; Path=/` },
      }),
    );
    fetchMock.mockResolvedValueOnce(
      new Response('data: {"event":"message","answer":"已通过WebVPN返回"}\n\n', {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
      }),
    );

    const res = await app.request(
      '/api/ai/deepseek/chat-messages',
      {
        method: 'POST',
        headers: {
          'X-Client-Session': token,
          'X-DeepSeek-Token': 'ds-tok',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ query: '测试网络回退' }),
      },
      TEST_ENV,
    );

    expect(res.status).toBe(200);
    expect(await res.text()).toContain('已通过WebVPN返回');
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain('webvpn.hunau.edu.cn/login');
    expect(String(fetchMock.mock.calls[2]?.[0])).toContain('webvpn.hunau.edu.cn/https/');
  });
});
