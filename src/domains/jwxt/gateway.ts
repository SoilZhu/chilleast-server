import { CampusEndpoints } from '../../core/endpoints';
import { NetworkFailureError, SessionExpiredError } from '../../core/errors';
import type { CampusHttpResponse } from '../../core/http';
import type { SessionContext } from '../../core/session';
import { ensureWebVpnSession, requestWithWebVpn } from '../../core/webvpn';
import {
  DEFAULT_JWXT_KBJCMS_ID,
  JWXT_MATRIX_PAGE_PATHS,
  type JwxtMatrixQueryType,
  type JwxtOption,
  type JwxtQueryOptions,
  type JwxtScheduleAdjustment,
  type JwxtTimetableCellEntry,
  type JwxtTrainingPlanCourse,
  type JwxtTrainingProgram,
  parseAjaxOptions,
  parseMatrixTimetable,
  parsePersonalTimetable,
  parseQueryOptions,
  parseScheduleAdjustments,
  parseSectionCount,
  parseTrainingPlanExecution,
  parseTrainingProgram,
} from './parser';

const JWXT_BASE = CampusEndpoints.jwxtJsxsdBaseUrl;

export interface JwxtClassTimetableFilter {
  semester: string;
  kbjcmsId?: string;
  departmentId?: string;
  grade?: string;
  majorId?: string;
  classId?: string;
  className?: string;
  weekStart?: string;
  weekEnd?: string;
  weekdayStart?: string;
  weekdayEnd?: string;
  sectionStart?: string;
  sectionEnd?: string;
}

export interface JwxtTeacherTimetableFilter {
  semester: string;
  kbjcmsId?: string;
  departmentId?: string;
  titleCode?: string;
  teacherId?: string;
  teacherName?: string;
  weekStart?: string;
  weekEnd?: string;
  weekdayStart?: string;
  weekdayEnd?: string;
  sectionStart?: string;
  sectionEnd?: string;
}

export interface JwxtClassroomTimetableFilter {
  semester: string;
  kbjcmsId?: string;
  departmentId?: string;
  campusId?: string;
  buildingId?: string;
  roomId?: string;
  roomName?: string;
  weekStart?: string;
  weekEnd?: string;
  weekdayStart?: string;
  weekdayEnd?: string;
  sectionStart?: string;
  sectionEnd?: string;
}

export interface JwxtCourseTimetableFilter {
  semester: string;
  kbjcmsId?: string;
  departmentId?: string;
  offeringDepartmentId?: string;
  courseAttribute?: string;
  courseId?: string;
  courseName?: string;
  weekStart?: string;
  weekEnd?: string;
  weekdayStart?: string;
  weekdayEnd?: string;
  sectionStart?: string;
  sectionEnd?: string;
}

function isExpiredResponse(res: CampusHttpResponse): boolean {
  if (res.statusCode === 401 || res.statusCode === 302) {
    const loc = res.headers.get('location') ?? '';
    if (loc.includes('cas/login') || loc.includes('sso.jsp')) {
      return true;
    }
  }
  return res.body.includes('cas/login') || res.body.includes('请先登录');
}

function requireBody(res: CampusHttpResponse, endpoint: string): string {
  if (res.statusCode < 200 || res.statusCode >= 300) {
    throw new NetworkFailureError(
      `教务系统请求失败（HTTP ${res.statusCode}）`,
      `jwxt_http_${res.statusCode}`,
    );
  }
  if (!res.body) {
    throw new NetworkFailureError(`教务系统返回空响应（${endpoint}）`, 'jwxt_empty_body');
  }
  return res.body;
}

async function ensureJwxtSession(session: SessionContext, force = false): Promise<void> {
  await ensureWebVpnSession(session.http, force);
  if (!force && session.cookieJar.getCookieValue('JSESSIONID', 'jwxt.hunau.edu.cn')) {
    return;
  }
  await requestWithWebVpn(session, 'GET', CampusEndpoints.jwxtSsoUrl, {
    followRedirects: true,
    maxRedirects: 10,
  });
}

async function executeWithSession(
  session: SessionContext,
  send: () => Promise<CampusHttpResponse>,
): Promise<CampusHttpResponse> {
  await ensureJwxtSession(session, false);
  let res = await send();
  if (isExpiredResponse(res)) {
    await ensureJwxtSession(session, true);
    res = await send();
    if (isExpiredResponse(res)) {
      throw new SessionExpiredError('教务系统会话已过期，请重新登录');
    }
  }
  return res;
}

async function jwxtGet(
  session: SessionContext,
  path: string,
  queryParameters?: Record<string, string>,
): Promise<CampusHttpResponse> {
  const url = new URL(`${JWXT_BASE}${path}`);
  if (queryParameters) {
    for (const [k, v] of Object.entries(queryParameters)) {
      url.searchParams.set(k, v);
    }
  }
  return executeWithSession(session, () =>
    requestWithWebVpn(session, 'GET', url, { followRedirects: false }),
  );
}

async function jwxtPostForm(
  session: SessionContext,
  path: string,
  fields: Record<string, string>,
): Promise<CampusHttpResponse> {
  const url = new URL(`${JWXT_BASE}${path}`);
  const body = Object.entries(fields)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
  return executeWithSession(session, () =>
    requestWithWebVpn(session, 'POST', url, {
      followRedirects: false,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body,
    }),
  );
}

export async function fetchPersonalTimetableOptions(
  session: SessionContext,
): Promise<JwxtQueryOptions> {
  const res = await jwxtGet(session, '/xskb/xskb_list.do');
  return parseQueryOptions(requireBody(res, '/xskb/xskb_list.do'));
}

export async function fetchMatrixFilterOptions(
  session: SessionContext,
  type: JwxtMatrixQueryType,
): Promise<JwxtQueryOptions> {
  const pagePath = JWXT_MATRIX_PAGE_PATHS[type];
  const res = await jwxtGet(session, pagePath);
  return parseQueryOptions(requireBody(res, pagePath));
}

export async function fetchAdjustmentOptions(
  session: SessionContext,
): Promise<JwxtQueryOptions> {
  const res = await jwxtGet(session, '/xskb/xskb_ttkmx.do');
  return parseQueryOptions(requireBody(res, '/xskb/xskb_ttkmx.do'));
}

export async function fetchPersonalTimetable(
  session: SessionContext,
  params?: { semester?: string; week?: string; kbjcmsId?: string },
): Promise<JwxtTimetableCellEntry[]> {
  const fields: Record<string, string> = {};
  if (params?.semester !== undefined) fields.xnxq01id = params.semester;
  if (params?.week !== undefined) fields.zc = params.week;
  if (params?.kbjcmsId !== undefined) fields.kbjcmsid = params.kbjcmsId;

  const hasParams = Object.keys(fields).length > 0;
  const res = hasParams
    ? await jwxtPostForm(session, '/xskb/xskb_list.do', fields)
    : await jwxtGet(session, '/xskb/xskb_list.do');
  return parsePersonalTimetable(requireBody(res, '/xskb/xskb_list.do'));
}

export async function fetchClassTimetable(
  session: SessionContext,
  filter: JwxtClassTimetableFilter,
): Promise<JwxtTimetableCellEntry[]> {
  const res = await jwxtPostForm(session, '/kbcx/kbxx_xzb_ifr', {
    xnxqh: filter.semester,
    kbjcmsid: filter.kbjcmsId ?? DEFAULT_JWXT_KBJCMS_ID,
    skyx: filter.departmentId ?? '',
    sknj: filter.grade ?? '',
    skzy: filter.majorId ?? '',
    skbjid: filter.classId ?? '',
    skbj: filter.className ?? '',
    zc1: filter.weekStart ?? '',
    zc2: filter.weekEnd ?? '',
    skxq1: filter.weekdayStart ?? '',
    skxq2: filter.weekdayEnd ?? '',
    jc1: filter.sectionStart ?? '',
    jc2: filter.sectionEnd ?? '',
  });
  return parseMatrixTimetable(requireBody(res, '/kbcx/kbxx_xzb_ifr'));
}

export async function fetchTeacherTimetable(
  session: SessionContext,
  filter: JwxtTeacherTimetableFilter,
): Promise<JwxtTimetableCellEntry[]> {
  const res = await jwxtPostForm(session, '/kbcx/kbxx_teacher_ifr', {
    xnxqh: filter.semester,
    kbjcmsid: filter.kbjcmsId ?? DEFAULT_JWXT_KBJCMS_ID,
    skyx: filter.departmentId ?? '',
    jszc: filter.titleCode ?? '',
    skjsid: filter.teacherId ?? '',
    skjs: filter.teacherName ?? '',
    zc1: filter.weekStart ?? '',
    zc2: filter.weekEnd ?? '',
    skxq1: filter.weekdayStart ?? '',
    skxq2: filter.weekdayEnd ?? '',
    jc1: filter.sectionStart ?? '',
    jc2: filter.sectionEnd ?? '',
  });
  return parseMatrixTimetable(requireBody(res, '/kbcx/kbxx_teacher_ifr'));
}

export async function fetchClassroomTimetable(
  session: SessionContext,
  filter: JwxtClassroomTimetableFilter,
): Promise<JwxtTimetableCellEntry[]> {
  const res = await jwxtPostForm(session, '/kbcx/kbxx_classroom_ifr', {
    xnxqh: filter.semester,
    kbjcmsid: filter.kbjcmsId ?? DEFAULT_JWXT_KBJCMS_ID,
    skyx: filter.departmentId ?? '',
    xqid: filter.campusId ?? '',
    jzwid: filter.buildingId ?? '',
    skjsid: filter.roomId ?? '',
    skjs: filter.roomName ?? '',
    zc1: filter.weekStart ?? '',
    zc2: filter.weekEnd ?? '',
    skxq1: filter.weekdayStart ?? '',
    skxq2: filter.weekdayEnd ?? '',
    jc1: filter.sectionStart ?? '',
    jc2: filter.sectionEnd ?? '',
  });
  return parseMatrixTimetable(requireBody(res, '/kbcx/kbxx_classroom_ifr'));
}

export async function fetchCourseTimetable(
  session: SessionContext,
  filter: JwxtCourseTimetableFilter,
): Promise<JwxtTimetableCellEntry[]> {
  const res = await jwxtPostForm(session, '/kbcx/kbxx_kc_ifr', {
    xnxqh: filter.semester,
    kbjcmsid: filter.kbjcmsId ?? DEFAULT_JWXT_KBJCMS_ID,
    skyx: filter.departmentId ?? '',
    kkyx: filter.offeringDepartmentId ?? '',
    zzdKcSX: filter.courseAttribute ?? '',
    kcid: filter.courseId ?? '',
    kcmc: filter.courseName ?? '',
    zc1: filter.weekStart ?? '',
    zc2: filter.weekEnd ?? '',
    skxq1: filter.weekdayStart ?? '',
    skxq2: filter.weekdayEnd ?? '',
    jc1: filter.sectionStart ?? '',
    jc2: filter.sectionEnd ?? '',
  });
  return parseMatrixTimetable(requireBody(res, '/kbcx/kbxx_kc_ifr'));
}

export async function fetchMajors(
  session: SessionContext,
  departmentId: string,
  grade = '',
): Promise<JwxtOption[]> {
  const res = await jwxtGet(session, '/kbcx/getZyByAjax', {
    skyx: departmentId,
    sknj: grade,
  });
  return parseAjaxOptions(requireBody(res, '/kbcx/getZyByAjax'));
}

export async function fetchBuildings(
  session: SessionContext,
  campusId: string,
): Promise<JwxtOption[]> {
  const res = await jwxtPostForm(session, '/kbcx/getJxlByAjax', {
    xqid: campusId,
  });
  return parseAjaxOptions(requireBody(res, '/kbcx/getJxlByAjax'));
}

export async function fetchSectionCount(
  session: SessionContext,
  semester: string,
  kbjcmsId = DEFAULT_JWXT_KBJCMS_ID,
): Promise<number> {
  const res = await jwxtGet(session, '/kbxx/initJc', {
    xnxq: semester,
    kbjcmsid: kbjcmsId,
  });
  return parseSectionCount(requireBody(res, '/kbxx/initJc'));
}

export async function fetchScheduleAdjustments(
  session: SessionContext,
  semester: string,
): Promise<JwxtScheduleAdjustment[]> {
  const res = await jwxtPostForm(session, '/xskb/loadTtkMxList', {
    xnxqid: semester,
  });
  return parseScheduleAdjustments(requireBody(res, '/xskb/loadTtkMxList'));
}

export async function fetchTrainingProgram(
  session: SessionContext,
): Promise<JwxtTrainingProgram> {
  const res = await jwxtGet(session, '/pyfa/topyfamx');
  return parseTrainingProgram(requireBody(res, '/pyfa/topyfamx'));
}

export async function fetchTrainingPlanExecution(
  session: SessionContext,
  select = '',
): Promise<JwxtTrainingPlanCourse[]> {
  const res = select
    ? await jwxtPostForm(session, '/pyfa/pyfa_query', { select })
    : await jwxtGet(session, '/pyfa/pyfa_query');
  return parseTrainingPlanExecution(requireBody(res, '/pyfa/pyfa_query'));
}
