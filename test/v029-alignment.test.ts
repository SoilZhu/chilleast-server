import { describe, expect, it } from 'vitest';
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
