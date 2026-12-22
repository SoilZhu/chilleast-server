import { afterEach, describe, expect, it, vi } from 'vitest';
import { sealAesGcm } from '../src/core/crypto';
import type { SessionState } from '../src/core/session';
import { WebVpnUrlCodec } from '../src/core/webvpn';
import {
  parseDeepSeekConversation,
  parseDeepSeekMessage,
  parseDeepSeekSseLine,
} from '../src/domains/deepseek/gateway';
import {
  parseEmailApplySubmitResult,
  validateEmailAccountPrefix,
  validateEmailPassword,
} from '../src/domains/email-apply/gateway';
import {
  parseAjaxOptions,
  parseMatrixTimetable,
  parsePersonalTimetable,
  parseQueryOptions,
  parseScheduleAdjustments,
  parseSectionCount,
  parseTrainingPlanExecution,
  parseTrainingProgram,
} from '../src/domains/jwxt/parser';
import app from '../src/index';

describe('WebVpnUrlCodec (v0.2.7)', () => {
  const codec = new WebVpnUrlCodec();

  it('shouldProxy matches *.hunau.edu.cn excluding sso and webvpn', () => {
    expect(codec.shouldProxy(new URL('https://portal.hunau.edu.cn/'))).toBe(true);
    expect(codec.shouldProxy(new URL('http://jwxt.hunau.edu.cn/jsxsd/'))).toBe(true);
    expect(codec.shouldProxy(new URL('https://deepseek.hunau.edu.cn/api/passport'))).toBe(true);
    expect(codec.shouldProxy(new URL('https://sso.hunau.edu.cn/cas/login'))).toBe(false);
    expect(codec.shouldProxy(new URL('https://webvpn.hunau.edu.cn/login'))).toBe(false);
    expect(codec.shouldProxy(new URL('https://auth.chaoxing.com/'))).toBe(false);
  });

  it('encode and decode round-trip across schemes, ports, and queries', () => {
    const samples = [
      'https://portal.hunau.edu.cn/fusion/page/toWorkDesk?tab=1#top',
      'http://jwxt.hunau.edu.cn/jsxsd/',
      'https://gy.hunau.edu.cn:8443/wap/main?id=42',
      'https://deepseek.hunau.edu.cn/api/chat-messages',
    ];
    for (const raw of samples) {
      const original = new URL(raw);
      const encoded = codec.encode(original);
      expect(encoded.hostname).toBe('webvpn.hunau.edu.cn');
      expect(codec.isWebVpnUri(encoded)).toBe(true);
      const decoded = codec.decode(encoded);
      expect(decoded.toString()).toBe(original.toString());
    }
  });
});

describe('JwxtHtmlParser (v0.2.8)', () => {
  it('parses personal timetable and unscheduled courses (#dataTables)', () => {
    const html = `
      <table id="timetable">
        <tr><th>节次</th><th>一</th><th>二</th><th>三</th><th>四</th><th>五</th><th>六</th><th>日</th></tr>
        <tr>
          <th>1-2节</th>
          <td>
            <div class="kbcontent">
              高等数学<br>
              <font title="教师">张老师</font><br>
              <font title="周次(节次)">1-16(周)</font><br>
              <font title="教室">十教101</font>
            </div>
          </td>
          <td></td><td></td><td></td><td></td><td></td><td></td>
        </tr>
      </table>
      <table id="dataTables">
        <tr><th>序号</th><th>班级</th><th>课程号</th><th>课程名</th><th>教师</th><th>学分</th><th>学时</th><th>课程性质</th><th>课程属性</th></tr>
        <tr><th>1</th><td>计科2401</td><td>CS101</td><td>专业认知实习</td><td>李老师</td><td>1.0</td><td>16</td><td>实践</td><td>必修</td></tr>
      </table>
    `;
    const entries = parsePersonalTimetable(html);
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({
      dayOfWeek: 1,
      courseName: '高等数学',
      teacher: '张老师',
      weeksText: '1-16(周)',
      classroom: '十教101',
    });
    expect(entries[1]).toMatchObject({
      dayOfWeek: 0,
      sectionSlot: '无课表',
      courseCode: 'CS101',
      courseName: '专业认知实习',
      teacher: '李老师',
      classesText: '计科2401',
      weeksText: '实践 · 必修',
    });
  });

  it('parses matrix timetable, query options, ajax options, and section count', () => {
    const matrixHtml = `
      <table id="timetable">
        <tr><th></th><th>星期一</th><th>星期二</th><th>星期三</th><th>星期四</th><th>星期五</th><th>星期六</th><th>星期日</th><th>备注</th></tr>
        <tr><th>课程\\节次</th><th>1-2</th><th>1-2</th><th>1-2</th><th>1-2</th><th>1-2</th><th>1-2</th><th>1-2</th><th>备注</th></tr>
        <tr>
          <td>计科2401</td>
          <td><div class="kbcontent1">CS10200<br>数据结构<br>计科2401班<br>王老师(1-16周)<br>十教202</div></td>
          <td></td><td></td><td></td><td></td><td></td><td></td><td></td>
        </tr>
      </table>
    `;
    const matrix = parseMatrixTimetable(matrixHtml);
    expect(matrix).toHaveLength(1);
    expect(matrix[0]).toMatchObject({
      rowLabel: '计科2401',
      dayOfWeek: 1,
      courseCode: 'CS10200',
      courseName: '数据结构',
      teacher: '王老师',
      weeksText: '(1-16周)',
      classroom: '十教202',
    });

    const optHtml = `
      <select name="xnxqh"><option value="2025-2026-1" selected>2025-2026-1</option></select>
      <select id="skyx"><option value="01">信息学院</option></select>
    `;
    const opts = parseQueryOptions(optHtml);
    expect(opts.defaultSemester).toBe('2025-2026-1');
    expect(opts.departments).toEqual([{ value: '01', label: '信息学院' }]);

    expect(parseAjaxOptions('[{"dm":"0101","dmmc":"计算机科学与技术"}]')).toEqual([
      { value: '0101', label: '计算机科学与技术' },
    ]);
    expect(parseSectionCount('{"mtdjs":12,"success":true}')).toBe(12);
  });

  it('parses schedule adjustments, training program, and training plan execution', () => {
    const adjHtml = `
      <table class="layui-table">
        <tr><th>序号</th></tr>
        <tr>
          <td>1</td><td>CS101</td><td>高等数学</td><td>张老师</td><td>计科2401</td>
          <td>理学院</td><td>调课</td><td>1-16</td><td>周一1-2</td><td>十教101</td>
          <td>第5周</td><td>第6周</td><td>周三3-4</td><td>十教102</td><td>正常</td><td>已审核</td>
        </tr>
      </table>
    `;
    const adjs = parseScheduleAdjustments(adjHtml);
    expect(adjs).toHaveLength(1);
    expect(adjs[0]).toMatchObject({
      courseCode: 'CS101',
      courseName: '高等数学',
      newLocation: '十教102',
      status: '已审核',
    });

    const progHtml = `
      <table id="dataList">
        <tr><td>培养目标：培养高素质人才</td></tr>
        <tr><td>课程设置总表</td></tr>
      </table>
      <table id="mxh">
        <tr><th>课程体系</th><th>课程代码</th><th>课程名称</th></tr>
        <tr>
          <td>必修</td><td>CS101</td><td>高等数学</td><td>已修</td><td>必修</td>
          <td>公共基础</td><td>4.0</td><td>64</td><td>0</td><td>0</td><td>0</td><td>64</td><td>1</td>
        </tr>
        <tr><td>小计</td><td>4.0</td><td></td><td></td><td></td><td></td><td>64</td><td></td></tr>
      </table>
    `;
    const prog = parseTrainingProgram(progHtml);
    expect(prog.objectives).toEqual(['培养目标：培养高素质人才']);
    expect(prog.groups).toHaveLength(1);
    expect(prog.groups[0]?.title).toBe('必修');
    expect(prog.groups[0]?.courses[0]?.courseName).toBe('高等数学');

    const planHtml = `
      <table id="dataList">
        <tr><th>序号</th></tr>
        <tr><td>1</td><td>1</td><td>CS101</td><td>高等数学</td><td>理学院</td><td>4.0</td><td>64</td><td>考试</td><td>必修</td><td>通识</td><td>是</td><td>90</td></tr>
      </table>
    `;
    const plan = parseTrainingPlanExecution(planHtml);
    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({
      courseCode: 'CS101',
      courseName: '高等数学',
      examScore: '90',
    });
  });
});

describe('EmailApply validators & parser (v0.2.9)', () => {
  it('validates email account prefixes and passwords', () => {
    expect(validateEmailAccountPrefix('ab')).toBeNull();
    expect(validateEmailAccountPrefix('student_2025.test-1')).toBeNull();
    expect(validateEmailAccountPrefix('a')).not.toBeNull();
    expect(validateEmailAccountPrefix('.abc')).not.toBeNull();
    expect(validateEmailAccountPrefix('abc_')).not.toBeNull();
    expect(validateEmailAccountPrefix('ab..cd')).not.toBeNull();
    expect(validateEmailAccountPrefix('ab@cd')).not.toBeNull();

    expect(validateEmailPassword('Abc9!def', 'student01')).toBeNull();
    expect(validateEmailPassword('Ab1')).not.toBeNull();
    expect(validateEmailPassword('abcdef12')).not.toBeNull();
    expect(validateEmailPassword('AAAbbb12')).not.toBeNull();
    expect(validateEmailPassword('AbcStudent01', 'student01')).not.toBeNull();
    expect(validateEmailPassword('Abc123456')).not.toBeNull();
  });

  it('parses submit result', () => {
    expect(parseEmailApplySubmitResult({ state: true })).toMatchObject({
      success: true,
      isAlreadyApplied: false,
    });
    expect(
      parseEmailApplySubmitResult({
        state: false,
        validate: {
          form: [{ display_name: '每个账号只能申请一个邮箱', message: '您名下已有一个企业邮箱，无法再次申请！' }],
          fields: [],
        },
      }),
    ).toMatchObject({
      success: false,
      isAlreadyApplied: true,
    });
  });
});

describe('DeepSeek SSE & models (v0.2.9)', () => {
  it('parses SSE lines and models', () => {
    expect(parseDeepSeekSseLine('')).toBeNull();
    expect(parseDeepSeekSseLine('event: ping')).toBeNull();
    expect(parseDeepSeekSseLine('data: [DONE]')).toBeNull();

    const started = parseDeepSeekSseLine(
      `data: ${JSON.stringify({ event: 'workflow_started', conversation_id: 'conv-1', message_id: 'msg-1', task_id: 'task-1' })}`,
    );
    expect(started).toMatchObject({
      type: 'workflowStarted',
      conversationId: 'conv-1',
      messageId: 'msg-1',
      taskId: 'task-1',
    });

    const delta = parseDeepSeekSseLine(
      `data: ${JSON.stringify({ event: 'message', conversation_id: 'conv-1', message_id: 'msg-1', answer: '你好！' })}`,
    );
    expect(delta).toMatchObject({
      type: 'messageDelta',
      answerDelta: '你好！',
    });

    const errEv = parseDeepSeekSseLine(
      `data: ${JSON.stringify({ event: 'error', message: 'rate limited' })}`,
    );
    expect(errEv).toMatchObject({
      type: 'error',
      errorMessage: 'rate limited',
    });

    const conv = parseDeepSeekConversation({ id: 'c-1', name: '你好', created_at: 1700000000, updated_at: 1700000100 });
    expect(conv).toMatchObject({ id: 'c-1', name: '你好', updatedAt: 1700000100 });

    const msg = parseDeepSeekMessage({
      id: 'm-1',
      conversation_id: 'c-1',
      parent_message_id: '',
      query: '你是谁',
      answer: '我是校园助手',
      created_at: 1700000050,
    });
    expect(msg).toMatchObject({
      id: 'm-1',
      parentMessageId: null,
      query: '你是谁',
      answer: '我是校园助手',
    });
  });
});

describe('New route auth guards', () => {
  const env = {
    SERVICE_NAME: 'chilleast-server-test',
    SESSION_KEY: 'test-session-key-must-be-at-least-32-chars!!',
  };

  it('rejects unauthenticated requests to /api/jwxt, /api/email-apply, and /api/deepseek', async () => {
    for (const path of ['/api/jwxt/options/personal', '/api/email-apply/form', '/api/deepseek/site']) {
      const res = await app.request(path, { method: 'GET' }, env);
      expect(res.status).toBe(401);
      const json = (await res.json()) as { ok: boolean; error: { code: string } };
      expect(json.ok).toBe(false);
      expect(json.error.code).toBe('unauthorized');
    }
  });
});

describe('EmailApply consolidated route contracts', () => {
  const env = {
    SERVICE_NAME: 'chilleast-server-test',
    SESSION_KEY: 'test-session-key-must-be-at-least-32-chars!!',
  };

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function makeToken(): Promise<string> {
    const state: SessionState = {
      v: 1,
      identity: { username: '202400000001', realName: '张三', userId: 'u-1' },
      cookies: [],
      issuedAt: Date.now(),
    };
    return sealAesGcm(JSON.stringify(state), env.SESSION_KEY);
  }

  function mockEmailApplyRpcs(options?: {
    failPurposes?: boolean;
    submitResult?: Record<string, unknown>;
    onSubmitPayload?: (params: unknown) => void;
  }) {
    const authUser = {
      id: 'u-1',
      display_name: '张三',
      account: '202400000001',
      department: { id: 'dept-1', display_name: '信息学院' },
      mobile_phone: '13800000000',
      user_type: { display_name: '本科生' },
    };

    return vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      const payload = JSON.parse(String(init?.body ?? '{}')) as { method: string; params?: unknown };
      switch (payload.method) {
        case '/v2/login/isAuthenticated':
          return new Response(JSON.stringify({ result: authUser }), { status: 200 });
        case '/v2/workorder/serviceitem/card/havePower':
          return new Response(JSON.stringify({ result: true }), { status: 200 });
        case '/v2/workorder/orderConfig/getNodeByServiceCatalog':
          return new Response(JSON.stringify({ result: 'node-custom' }), { status: 200 });
        case '/v2/workorder/view/form/getNotRelationOrderForm':
          return new Response(
            JSON.stringify({ result: [{ widgetId: 'form-custom', ci_type: { id: 'ci-custom' } }] }),
            { status: 200 },
          );
        case '/v2/workorder/action/list':
          return new Response(
            JSON.stringify({ result: [{ id: 'act-submit', display_name: '提交' }] }),
            { status: 200 },
          );
        case '/v2/cmdb/meta/lookup/page':
          if (options?.failPurposes) {
            return new Response(JSON.stringify({ error: { message: 'lookup unavailable' } }), { status: 200 });
          }
          return new Response(
            JSON.stringify({
              result: {
                data: [
                  { id: 'p-1', name: 'personal', display_name: '个人使用' },
                  { id: 'p-2', name: 'lab', display_name: '实验室' },
                ],
              },
            }),
            { status: 200 },
          );
        case '/v2/workorder/formRule/execute':
          return new Response(JSON.stringify({ result: {} }), { status: 200 });
        case '/v2/workorder/action/executeWithValidate':
          options?.onSubmitPayload?.(payload.params);
          return new Response(
            JSON.stringify({ result: options?.submitResult ?? { state: true } }),
            { status: 200 },
          );
        default:
          return new Response(JSON.stringify({ result: null }), { status: 200 });
      }
    });
  }

  it('preserves distinct form response shapes for /api/ehall/email-apply/form and /api/email-apply/form', async () => {
    const token = await makeToken();
    mockEmailApplyRpcs();

    const ehallRes = await app.request(
      '/api/ehall/email-apply/form',
      { headers: { 'X-Client-Session': token } },
      env,
    );
    expect(ehallRes.status).toBe(200);
    const ehallBody = (await ehallRes.json()) as {
      ok: boolean;
      data: Record<string, unknown>;
    };
    expect(ehallBody.ok).toBe(true);
    expect(ehallBody.data).toMatchObject({
      hasPermission: true,
      formId: 'form-custom',
      nodeId: 'node-custom',
      actionId: 'act-submit',
      recordType: 'ci-custom',
      userInfo: { id: 'u-1', display_name: '张三' },
      purposes: [
        { id: 'p-1', name: 'personal', display_name: '个人使用' },
        { id: 'p-2', name: 'lab', display_name: '实验室' },
      ],
    });
    expect('rawDefaults' in ehallBody.data).toBe(false);
    expect('purposesLoaded' in ehallBody.data).toBe(false);

    for (const path of ['/api/email-apply/form', '/api/campus/email-apply/form']) {
      const legacyRes = await app.request(
        path,
        { headers: { 'X-Client-Session': token } },
        env,
      );
      expect(legacyRes.status, path).toBe(200);
      const legacyBody = (await legacyRes.json()) as {
        ok: boolean;
        data: {
          hasPermission: boolean;
          formId: string;
          nodeId: string;
          actionId: string;
          recordType: string;
          userInfo: Record<string, unknown>;
          purposes: Array<Record<string, unknown>>;
          rawDefaults: Record<string, unknown>;
        };
      };
      expect(legacyBody.ok).toBe(true);
      expect(legacyBody.data.userInfo).toEqual({
        userId: 'u-1',
        name: '张三',
        studentId: '202400000001',
        departmentId: 'dept-1',
        departmentName: '信息学院',
        mobilePhone: '13800000000',
        isStudent: true,
        emailDomain: '@stu.hunau.edu.cn',
      });
      expect(legacyBody.data.purposes).toEqual([
        { id: 'p-1', name: 'personal', displayName: '个人使用' },
        { id: 'p-2', name: 'lab', displayName: '实验室' },
      ]);
      expect(legacyBody.data.rawDefaults).toMatchObject({
        type: 'ci-custom',
        apply_user: 'u-1',
        xm: '张三',
        xgh: '202400000001',
        bumen: 'dept-1',
        sqyt: 'personal',
      });
    }
  });

  it('preserves fallback personal purpose when lookup/page fails on /api/email-apply/form', async () => {
    const token = await makeToken();
    mockEmailApplyRpcs({ failPurposes: true });

    const legacyRes = await app.request(
      '/api/email-apply/form',
      { headers: { 'X-Client-Session': token } },
      env,
    );
    expect(legacyRes.status).toBe(200);
    const legacyBody = (await legacyRes.json()) as {
      data: { purposes: Array<{ id: string; name: string; displayName: string }> };
    };
    expect(legacyBody.data.purposes).toEqual([
      {
        id: 'de643ed2-6429-11ea-8858-43632a46d9e5',
        name: 'personal',
        displayName: '个人使用',
      },
    ]);

    const ehallRes = await app.request(
      '/api/ehall/email-apply/form',
      { headers: { 'X-Client-Session': token } },
      env,
    );
    expect(ehallRes.status).toBe(200);
    const ehallBody = (await ehallRes.json()) as { data: { purposes: unknown[] } };
    expect(ehallBody.data.purposes).toEqual([]);
  });

  it('rejects missing formState on /api/ehall/email-apply/submit but auto-loads it on /api/email-apply/submit', async () => {
    const token = await makeToken();
    let capturedSubmitParams: unknown = null;
    mockEmailApplyRpcs({
      onSubmitPayload: (params) => {
        capturedSubmitParams = params;
      },
    });

    const missingFormRes = await app.request(
      '/api/ehall/email-apply/submit',
      {
        method: 'POST',
        headers: { 'X-Client-Session': token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountPrefix: 'alice_01', password: 'Str0ngPwd!' }),
      },
      env,
    );
    expect(missingFormRes.status).toBe(400);

    const autoLoadRes = await app.request(
      '/api/email-apply/submit',
      {
        method: 'POST',
        headers: { 'X-Client-Session': token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountPrefix: 'alice_01', password: 'Str0ngPwd!', purposeName: 'lab' }),
      },
      env,
    );
    expect(autoLoadRes.status).toBe(200);
    const autoLoadBody = (await autoLoadRes.json()) as {
      ok: boolean;
      data: { success: boolean; isAlreadyApplied: boolean };
    };
    expect(autoLoadBody.ok).toBe(true);
    expect(autoLoadBody.data.success).toBe(true);
    const submitTuple = capturedSubmitParams as [string, [Record<string, unknown>, Record<string, unknown>, Record<string, unknown>], string[]];
    expect(submitTuple[0]).toBe('act-submit');
    expect(submitTuple[1][1]).toMatchObject({
      emailaccount: 'alice_01',
      sqyt: 'lab',
      xm: '张三',
      xgh: '202400000001',
    });
  });

  it('uses EhallRpcClient 401 retry behavior on /api/email-apply/form', async () => {
    const token = await makeToken();
    let havePowerAttempts = 0;
    let loginRelaxCalls = 0;
    const authUser = { id: 'u-1', display_name: '张三', account: '202400000001' };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('oauth') || !init?.body) {
        return new Response('', {
          status: 302,
          headers: { location: 'https://ehall.hunau.edu.cn/mobile/index.html?code=oauth-code-1&state=128516' },
        });
      }
      const payload = JSON.parse(String(init.body)) as { method: string };
      switch (payload.method) {
        case '/v2/login/isAuthenticated':
          return new Response(JSON.stringify({ result: authUser }), { status: 200 });
        case '/v2/mobile/access/userInfo/loginRelax':
          loginRelaxCalls++;
          return new Response(JSON.stringify({ result: authUser }), { status: 200 });
        case '/v2/workorder/serviceitem/card/havePower':
          havePowerAttempts++;
          if (havePowerAttempts === 1) {
            return new Response('Unauthorized', { status: 401 });
          }
          return new Response(JSON.stringify({ result: true }), { status: 200 });
        case '/v2/workorder/orderConfig/getNodeByServiceCatalog':
          return new Response(JSON.stringify({ result: 'node-1' }), { status: 200 });
        case '/v2/workorder/view/form/getNotRelationOrderForm':
          return new Response(JSON.stringify({ result: [{ widgetId: 'form-1', ci_type: 'ci-1' }] }), { status: 200 });
        case '/v2/workorder/action/list':
          return new Response(JSON.stringify({ result: [{ id: 'act-1', display_name: '提交' }] }), { status: 200 });
        case '/v2/cmdb/meta/lookup/page':
          return new Response(JSON.stringify({ result: { data: [] } }), { status: 200 });
        default:
          return new Response(JSON.stringify({ result: null }), { status: 200 });
      }
    });

    const res = await app.request(
      '/api/email-apply/form',
      { headers: { 'X-Client-Session': token } },
      env,
    );
    expect(res.status).toBe(200);
    expect(havePowerAttempts).toBe(2);
    expect(loginRelaxCalls).toBe(1);
  });
});
