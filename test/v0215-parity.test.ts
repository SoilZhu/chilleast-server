import { describe, expect, it } from 'vitest';
import { computeRelaxStamp, md5Hex } from '../src/core/crypto';
import { HttpRetryPolicy } from '../src/core/http-retry';
import { WebVpnUrlCodec } from '../src/core/webvpn';
import { parseStudentProfileData } from '../src/domains/academic/parser';
import { parseCampusBusSnapshot } from '../src/domains/campus-bus/gateway';
import {
  EMAIL_APPLY_DEFAULT_ACTION_ID,
  EMAIL_APPLY_DEFAULT_CI_TYPE_ID,
  EMAIL_APPLY_DEFAULT_FORM_ID,
  EMAIL_APPLY_DEFAULT_NODE_ID,
  EMAIL_APPLY_PURPOSE_LOOKUP_TYPE_ID,
  EMAIL_APPLY_SERVICE_CATALOG_ID,
  parseEmailApplySubmitResult,
  validateEmailAccountPrefix,
  validateEmailPassword,
} from '../src/domains/ehall/email-apply';
import {
  extractEhallValidationMessages,
  parseEhallSubmitResult,
  parseIconAttachment,
} from '../src/domains/ehall/gateway';
import * as emailApplyGateway from '../src/domains/email-apply/gateway';
import {
  parseJwxtAjaxOptions,
  parseJwxtGradeQueryOptions,
  parseJwxtGrades,
  parseJwxtPersonalTimetable,
  parseJwxtSectionCount,
  parseJwxtTrainingPlanExecution,
  parseJwxtTrainingProgram,
} from '../src/domains/jwxt/parser';

describe('WebVpnUrlCodec', () => {
  const codec = new WebVpnUrlCodec();

  it('encodes and decodes *.hunau.edu.cn URLs round-trip', () => {
    const raw = new URL('http://jwxt.hunau.edu.cn/jsxsd/xskb/xskb_list.do?xnxq=2026-2027-1');
    const encoded = codec.encode(raw);
    expect(encoded.hostname).toBe('webvpn.hunau.edu.cn');
    expect(codec.isWebVpnUri(encoded)).toBe(true);
    const decoded = codec.decode(encoded);
    expect(decoded.toString()).toBe(raw.toString());
  });

  it('excludes sso.hunau.edu.cn and webvpn.hunau.edu.cn', () => {
    const sso = new URL('https://sso.hunau.edu.cn/cas/login');
    const vpn = new URL('https://webvpn.hunau.edu.cn/login?cas_login=true');
    expect(codec.shouldProxy(sso)).toBe(false);
    expect(codec.encode(sso).toString()).toBe(sso.toString());
    expect(codec.shouldProxy(vpn)).toBe(false);
    expect(codec.isWebVpnLoginUri(vpn)).toBe(true);
  });

  it('preserves non-default ports', () => {
    const raw = new URL('http://jwxt.hunau.edu.cn:8080/jsxsd/sso.jsp');
    const encoded = codec.encode(raw);
    expect(encoded.pathname.startsWith('/http-8080/')).toBe(true);
    expect(codec.decode(encoded).toString()).toBe(raw.toString());
  });
});

describe('HttpRetryPolicy', () => {
  it('retries safe methods on transient status codes', () => {
    const p = HttpRetryPolicy.standard;
    expect(p.shouldRetryStatus(503, 0, 'GET')).toBe(true);
    expect(p.shouldRetryStatus(429, 1, 'HEAD')).toBe(true);
    expect(p.shouldRetryStatus(500, 0, 'GET')).toBe(false);
    expect(p.shouldRetryStatus(503, 2, 'GET')).toBe(false);
  });

  it('only retries POST when idempotentRead is enabled', () => {
    expect(HttpRetryPolicy.standard.shouldRetryStatus(503, 0, 'POST')).toBe(false);
    expect(HttpRetryPolicy.idempotentRead.shouldRetryStatus(503, 0, 'POST')).toBe(true);
  });

  it('clamps numeric Retry-After header to maxRetryAfterMs', () => {
    expect(HttpRetryPolicy.parseRetryAfterMs('3', 5000)).toBe(3000);
    expect(HttpRetryPolicy.parseRetryAfterMs('30', 5000)).toBe(5000);
    expect(HttpRetryPolicy.parseRetryAfterMs('invalid', 5000)).toBeNull();
  });
});

describe('computeRelaxStamp', () => {
  it('matches md5(jsonrpc: payload) + hex timestamp', () => {
    const payload = { jsonrpc: '2.0', method: '/v2/test', id: '1' };
    const ts = 1700000000000;
    expect(computeRelaxStamp(payload, ts)).toBe(
      md5Hex(`jsonrpc: ${JSON.stringify(payload)}`) + ts.toString(16),
    );
  });
});

describe('StudentProfile parser', () => {
  it('extracts 9 non-sensitive fields and omits sensitive fields', () => {
    const profile = parseStudentProfileData([
      {
        studentID: '202400000001',
        name: '张三',
        gender: '男',
        dateBirth: '2006-01-01',
        className: '软件工程2401',
        majorName: '软件工程',
        academy: '信息与智能科学技术学院',
        trainingLevel: '本科',
        inGrade: '2024',
        idCard: 'SHOULD_NOT_LEAK',
        phone: '13800000000',
      },
    ]);
    expect(profile).toEqual({
      studentId: '202400000001',
      name: '张三',
      gender: '男',
      dateBirth: '2006-01-01',
      className: '软件工程2401',
      majorName: '软件工程',
      academy: '信息与智能科学技术学院',
      trainingLevel: '本科',
      inGrade: '2024',
    });
    expect('idCard' in profile).toBe(false);
    expect('phone' in profile).toBe(false);
  });
});

describe('CampusBus snapshot parser', () => {
  it('parses gps_data, offline_buses, and service_time', () => {
    const snap = parseCampusBusSnapshot({
      data: {
        gps_data: [
          { bus_id: 1, lat: 28.18, lng: 113.08, status: 1, age: 2.5, stale: false, speed: 12 },
        ],
        offline_buses: [3, { bus_id: 5 }],
        server_time: 1700000000,
        service_time: { start: '07:00', end: '22:00' },
      },
    });
    expect(snap.rawPoints).toHaveLength(1);
    expect(snap.rawPoints[0]?.busId).toBe(1);
    expect(snap.offlineBusIds).toEqual([3, 5]);
    expect(snap.serviceHoursText).toBe('07:00 – 22:00');
  });
});

describe('JWXT parsers (v0.2.7 - v0.2.15)', () => {
  it('parses grade query options and default semester from frame HTML', () => {
    const queryHtml = `
      <select id="kksj"><option value="">---请选择---</option><option value="2025-2026-1">2025-2026-1</option></select>
      <select id="kcxz"><option value="01">必修</option></select>
      <select id="xsfs"><option value="all">显示全部成绩</option></select>
    `;
    const frameHtml = `<iframe src="/jsxsd/kscj/cjcx_list?kksj=2025-2026-1"></iframe>`;
    const opts = parseJwxtGradeQueryOptions(queryHtml, frameHtml);
    expect(opts.defaultSemester).toBe('2025-2026-1');
    expect(opts.semesters).toHaveLength(2);
    expect(opts.courseNatures[0]?.label).toBe('必修');
  });

  it('parses grade results with summary and 16 columns', () => {
    const html = `
      <body>
        <div>查询条件：2025-2026-1 所修门数：1 所修总学分：3 平均学分绩点：4.0 平均成绩：92</div>
        <table id="dataList">
          <tr><th>序号</th></tr>
          <tr>
            <td>1</td><td>2025-2026-1</td><td>CS101</td><td>高等数学</td>
            <td>92</td><td>90</td><td>93</td><td></td><td>3</td><td>48</td>
            <td>4.0</td><td></td><td>考试</td><td>正常考试</td><td>必修</td><td>公共基础课</td>
          </tr>
        </table>
      </body>
    `;
    const res = parseJwxtGrades(html);
    expect(res.conditionText).toBe('2025-2026-1');
    expect(res.summary).toEqual({
      courseCount: '1',
      totalCredits: '3',
      averageGpa: '4.0',
      averageScore: '92',
    });
    expect(res.items).toHaveLength(1);
    expect(res.items[0]?.courseName).toBe('高等数学');
    expect(res.items[0]?.score).toBe('92');
    expect(res.items[0]?.gpa).toBe('4.0');
  });

  it('parses personal timetable including unscheduled courses', () => {
    const html = `
      <table id="timetable">
        <tr><th></th><th>一</th></tr>
        <tr><th>1-2</th><td><div class="kbcontent">数据结构<br/><font title="教师">李四</font><br/><font title="周次">1-16周</font><br/><font title="教室">11教201</font></div></td></tr>
      </table>
      <table id="dataTables">
        <tr><th>序号</th></tr>
        <tr><th>1</th><td>软工2401</td><td>PR01</td><td>课程设计</td><td>王五</td><td></td><td></td><td>实践</td><td>必修</td></tr>
      </table>
    `;
    const entries = parseJwxtPersonalTimetable(html);
    expect(entries).toHaveLength(2);
    expect(entries[0]?.courseName).toBe('数据结构');
    expect(entries[0]?.teacher).toBe('李四');
    expect(entries[1]?.dayOfWeek).toBe(0);
    expect(entries[1]?.courseName).toBe('课程设计');
  });

  it('parses ajax options, section count, training program, and execution rows', () => {
    expect(parseJwxtAjaxOptions('[{"dm":"01","dmmc":"信息学院"}]')).toEqual([
      { value: '01', label: '信息学院' },
    ]);
    expect(parseJwxtSectionCount('{"mtdjs":12,"success":true}')).toBe(12);
    const exec = parseJwxtTrainingPlanExecution(`
      <table id="dataList">
        <tr><th>序号</th></tr>
        <tr><td>1</td><td>1</td><td>CS101</td><td>C语言</td><td>信息学院</td><td>4</td><td>64</td><td>考试</td><td>必修</td><td>专业基础</td><td>是</td><td>88</td></tr>
      </table>
    `);
    expect(exec).toHaveLength(1);
    expect(exec[0]?.courseName).toBe('C语言');
    const prog = parseJwxtTrainingProgram(`
      <table id="dataList">
        <tr><td>培养目标：培养优秀人才</td></tr>
        <tr><td><table id="mxh">
          <tr><td>必修</td><td>CS101</td><td>C语言</td><td>已修</td><td>必修</td><td>专业基础</td><td>4</td><td>48</td><td>0</td><td>0</td><td>16</td><td>64</td><td>1</td></tr>
          <tr><td>小计</td><td>4</td><td></td><td></td><td></td><td></td><td>64</td></tr>
        </table></td></tr>
      </table>
    `);
    expect(prog.groups).toHaveLength(1);
    expect(prog.groups[0]?.title).toBe('必修');
    expect(prog.groups[0]?.courses[0]?.courseName).toBe('C语言');
  });
});

describe('Ehall & Email Apply helpers', () => {
  it('parses iconAttachment from JSON string, array, or object', () => {
    expect(parseIconAttachment('{"id":"abc","fileName":"icon.png","url":"/icon.png"}')).toEqual({
      id: 'abc',
      fileName: 'icon.png',
      url: '/icon.png',
    });
    expect(parseIconAttachment([{ id: 'x', name: 'y' }])).toEqual({
      id: 'x',
      fileName: 'y',
      url: '',
    });
    expect(parseIconAttachment(null)).toBeNull();
  });

  it('validates email account prefix and password rules', () => {
    expect(validateEmailAccountPrefix('alice_01')).toBeNull();
    expect(validateEmailAccountPrefix('a')).not.toBeNull();
    expect(validateEmailAccountPrefix('.alice')).not.toBeNull();
    expect(validateEmailAccountPrefix('a..b')).not.toBeNull();
    expect(validateEmailPassword('Str0ngPwd!', 'alice')).toBeNull();
    expect(validateEmailPassword('weakpass', 'alice')).not.toBeNull();
    expect(validateEmailPassword('aaaB1234!', 'alice')).not.toBeNull();
    expect(validateEmailPassword('Alice123!', 'alice')).not.toBeNull();
    expect(parseEmailApplySubmitResult({ state: true }).success).toBe(true);
    expect(
      parseEmailApplySubmitResult({
        state: false,
        validate: { form: [{ message: '您已有一个企业邮箱' }] },
      }).isAlreadyApplied,
    ).toBe(true);
  });

  it('shares validation parsing between parseEhallSubmitResult and parseEmailApplySubmitResult', () => {
    const validate = {
      form: [{ message: '表单校验失败' }, { display_name: '仅含名称的表单错误' }],
      fields: [{ message: '  邮箱账号不可用  ' }, { display_name: '密码字段' }, { message: '   ' }],
    };
    const expectedErrors = ['表单校验失败', '仅含名称的表单错误', '邮箱账号不可用', '密码字段'];

    expect(extractEhallValidationMessages(validate)).toEqual(expectedErrors);
    expect(extractEhallValidationMessages(null)).toEqual([]);
    expect(extractEhallValidationMessages([])).toEqual([]);

    const ehallRes = parseEhallSubmitResult({ state: false, validate });
    const emailRes = parseEmailApplySubmitResult({ state: false, validate });
    expect(ehallRes).toEqual({
      success: false,
      message: expectedErrors.join('\n'),
      fieldErrors: expectedErrors,
    });
    expect(emailRes).toEqual({
      success: false,
      message: expectedErrors.join('\n'),
      isAlreadyApplied: false,
      fieldErrors: expectedErrors,
    });

    expect(parseEhallSubmitResult({ state: false, validate: {} })).toEqual({
      success: false,
      message: '提交未通过校验，请检查填写内容',
      fieldErrors: [],
    });
    expect(parseEmailApplySubmitResult({ state: false, validate: {} })).toEqual({
      success: false,
      message: '提交未通过校验，请检查填写内容',
      isAlreadyApplied: false,
      fieldErrors: [],
    });
  });

  it('re-exports canonical email-apply constants, validators, and parser from email-apply gateway', () => {
    expect(emailApplyGateway.EMAIL_APPLY_SERVICE_CATALOG_ID).toBe(EMAIL_APPLY_SERVICE_CATALOG_ID);
    expect(emailApplyGateway.EMAIL_APPLY_DEFAULT_FORM_ID).toBe(EMAIL_APPLY_DEFAULT_FORM_ID);
    expect(emailApplyGateway.EMAIL_APPLY_DEFAULT_NODE_ID).toBe(EMAIL_APPLY_DEFAULT_NODE_ID);
    expect(emailApplyGateway.EMAIL_APPLY_DEFAULT_ACTION_ID).toBe(EMAIL_APPLY_DEFAULT_ACTION_ID);
    expect(emailApplyGateway.EMAIL_APPLY_DEFAULT_CI_TYPE_ID).toBe(EMAIL_APPLY_DEFAULT_CI_TYPE_ID);
    expect(emailApplyGateway.EMAIL_APPLY_PURPOSE_LOOKUP_TYPE_ID).toBe(EMAIL_APPLY_PURPOSE_LOOKUP_TYPE_ID);
    expect(emailApplyGateway.validateEmailAccountPrefix).toBe(validateEmailAccountPrefix);
    expect(emailApplyGateway.validateEmailPassword).toBe(validateEmailPassword);
    expect(emailApplyGateway.parseEmailApplySubmitResult).toBe(parseEmailApplySubmitResult);
  });
});
