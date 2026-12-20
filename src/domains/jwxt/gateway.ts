import { CampusEndpoints } from '../../core/endpoints';
import { NetworkFailureError, SessionExpiredError } from '../../core/errors';
import type { CampusHttpResponse } from '../../core/http';
import type { SessionContext } from '../../core/session';
import { WebVpnUrlCodec } from '../../core/webvpn';
import { acquireWebVpnTicket, exchangeCasTicket } from '../auth/gateway';
import {
  DEFAULT_JWXT_KBJCMS_ID,
  JWXT_MATRIX_PAGE_PATHS,
  type JwxtGradeFilter,
  type JwxtGradeQueryOptions,
  type JwxtGradeResult,
  type JwxtMatrixQueryType,
  type JwxtOption,
  type JwxtQueryOptions,
  type JwxtScheduleAdjustment,
  type JwxtTimetableCellEntry,
  type JwxtTrainingPlanCourse,
  type JwxtTrainingProgram,
  parseJwxtAjaxOptions,
  parseJwxtGradeQueryOptions,
  parseJwxtGrades,
  parseJwxtMatrixTimetable,
  parseJwxtPersonalTimetable,
  parseJwxtQueryOptions,
  parseJwxtScheduleAdjustments,
  parseJwxtSectionCount,
  parseJwxtTrainingPlanExecution,
  parseJwxtTrainingProgram,
} from './parser';

const JWXT_BASE = CampusEndpoints.jwxtJsxsdBaseUrl;
const webvpn = new WebVpnUrlCodec();

function toWebVpnUrl(url: string | URL): URL {
  const parsed = typeof url === 'string' ? new URL(url) : url;
  return webvpn.encode(parsed);
}

function isExpiredResponse(res: CampusHttpResponse): boolean {
  if (res.statusCode === 401 || res.statusCode === 302) {
    const loc = res.headers.get('location') ?? '';
    if (loc.includes('cas/login') || loc.includes('sso.jsp')) return true;
    try {
      if (loc && webvpn.isWebVpnLoginUri(new URL(loc, CampusEndpoints.webvpnBaseUrl))) {
        return true;
      }
    } catch {
      // ignore invalid URL
    }
  }
  return res.body.includes('cas/login') || res.body.includes('请先登录');
}

function requireBody(res: CampusHttpResponse, endpoint: string): string {
  if (res.statusCode < 200 || res.statusCode >= 300) {
    throw new NetworkFailureError(`教务系统请求失败（HTTP ${res.statusCode}）`, `jwxt_http_${res.statusCode}`);
  }
  if (!res.body) {
    throw new NetworkFailureError(`教务系统返回空响应（${endpoint}）`, 'jwxt_empty_body');
  }
  return res.body;
}

async function ensureJwxtSession(
  session: SessionContext,
  force = false,
  useWebVpn = false,
): Promise<void> {
  const host = useWebVpn ? webvpn.vpnHost : new URL(JWXT_BASE).hostname;
  if (useWebVpn) {
    if (force || !session.cookieJar.getCookieValue('wengine_vpn_ticketwebvpn_hunau_edu_cn', host)) {
      await acquireWebVpnTicket(session.http);
    }
    return;
  }
  if (!force && session.cookieJar.getCookieValue('JSESSIONID', host)) return;
  await exchangeCasTicket(session.http, {
    serviceUri: `${JWXT_BASE}/sso.jsp`,
    expectedHost: host,
  });
}

async function jwxtRequest(
  session: SessionContext,
  send: (useWebVpn: boolean) => Promise<CampusHttpResponse>,
): Promise<CampusHttpResponse> {
  try {
    await ensureJwxtSession(session, false, false);
    let res = await send(false);
    if (isExpiredResponse(res)) {
      await ensureJwxtSession(session, true, false);
      res = await send(false);
      if (isExpiredResponse(res)) {
        throw new SessionExpiredError('教务系统会话已过期，请重新登录');
      }
    }
    return res;
  } catch (err) {
    if (err instanceof NetworkFailureError) {
      await ensureJwxtSession(session, false, true);
      let res = await send(true);
      if (isExpiredResponse(res)) {
        await ensureJwxtSession(session, true, true);
        res = await send(true);
        if (isExpiredResponse(res)) {
          throw new SessionExpiredError('教务系统会话已过期，请重新登录');
        }
      }
      return res;
    }
    throw err;
  }
}

async function jwxtGet(
  session: SessionContext,
  path: string,
  query?: Record<string, string>,
): Promise<CampusHttpResponse> {
  const url = new URL(`${JWXT_BASE}${path}`);
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      url.searchParams.set(k, v);
    }
  }
  return jwxtRequest(session, (useWebVpn) =>
    session.http.get(useWebVpn ? toWebVpnUrl(url) : url, { followRedirects: false, idempotent: true }),
  );
}

async function jwxtPostForm(
  session: SessionContext,
  path: string,
  fields: Record<string, string>,
): Promise<CampusHttpResponse> {
  const url = `${JWXT_BASE}${path}`;
  return jwxtRequest(session, (useWebVpn) =>
    session.http.postForm(useWebVpn ? toWebVpnUrl(url) : url, fields, {
      followRedirects: false,
      idempotent: true,
    }),
  );
}

export async function fetchJwxtPersonalTimetableOptions(
  session: SessionContext,
): Promise<JwxtQueryOptions> {
  const res = await jwxtGet(session, '/xskb/xskb_list.do');
  return parseJwxtQueryOptions(requireBody(res, '/xskb/xskb_list.do'));
}

export async function fetchJwxtMatrixFilterOptions(
  session: SessionContext,
  type: JwxtMatrixQueryType,
): Promise<JwxtQueryOptions> {
  const path = JWXT_MATRIX_PAGE_PATHS[type];
  const res = await jwxtGet(session, path);
  return parseJwxtQueryOptions(requireBody(res, path));
}

export async function fetchJwxtAdjustmentOptions(
  session: SessionContext,
): Promise<JwxtQueryOptions> {
  const res = await jwxtGet(session, '/xskb/xskb_ttkmx.do');
  return parseJwxtQueryOptions(requireBody(res, '/xskb/xskb_ttkmx.do'));
}

export async function fetchJwxtPersonalTimetable(
  session: SessionContext,
  opts?: { semester?: string; week?: string; kbjcmsId?: string },
): Promise<JwxtTimetableCellEntry[]> {
  const fields: Record<string, string> = {};
  if (opts?.semester) fields.xnxq01id = opts.semester;
  if (opts?.week) fields.zc = opts.week;
  if (opts?.kbjcmsId) fields.kbjcmsid = opts.kbjcmsId;

  const res =
    Object.keys(fields).length > 0
      ? await jwxtPostForm(session, '/xskb/xskb_list.do', fields)
      : await jwxtGet(session, '/xskb/xskb_list.do');
  return parseJwxtPersonalTimetable(requireBody(res, '/xskb/xskb_list.do'));
}

export async function fetchJwxtMatrixTimetable(
  session: SessionContext,
  type: JwxtMatrixQueryType,
  fields: Record<string, string>,
): Promise<JwxtTimetableCellEntry[]> {
  const pathMap: Record<JwxtMatrixQueryType, string> = {
    class: '/kbcx/kbxx_xzb_ifr',
    teacher: '/kbcx/kbxx_teacher_ifr',
    classroom: '/kbcx/kbxx_classroom_ifr',
    course: '/kbcx/kbxx_kc_ifr',
  };
  const path = pathMap[type];
  const res = await jwxtPostForm(session, path, fields);
  return parseJwxtMatrixTimetable(requireBody(res, path));
}

export async function fetchJwxtMajors(
  session: SessionContext,
  departmentId: string,
  grade = '',
): Promise<JwxtOption[]> {
  const res = await jwxtGet(session, '/kbcx/getZyByAjax', {
    skyx: departmentId,
    sknj: grade,
  });
  return parseJwxtAjaxOptions(requireBody(res, '/kbcx/getZyByAjax'));
}

export async function fetchJwxtBuildings(
  session: SessionContext,
  campusId: string,
): Promise<JwxtOption[]> {
  const res = await jwxtPostForm(session, '/kbcx/getJxlByAjax', { xqid: campusId });
  return parseJwxtAjaxOptions(requireBody(res, '/kbcx/getJxlByAjax'));
}

export async function fetchJwxtSectionCount(
  session: SessionContext,
  semester: string,
  kbjcmsId = DEFAULT_JWXT_KBJCMS_ID,
): Promise<number> {
  const res = await jwxtGet(session, '/kbxx/initJc', {
    xnxq: semester,
    kbjcmsid: kbjcmsId,
  });
  return parseJwxtSectionCount(requireBody(res, '/kbxx/initJc'));
}

export async function fetchJwxtScheduleAdjustments(
  session: SessionContext,
  semester: string,
): Promise<JwxtScheduleAdjustment[]> {
  const res = await jwxtPostForm(session, '/xskb/loadTtkMxList', { xnxqid: semester });
  return parseJwxtScheduleAdjustments(requireBody(res, '/xskb/loadTtkMxList'));
}

export async function fetchJwxtTrainingProgram(
  session: SessionContext,
): Promise<JwxtTrainingProgram> {
  const res = await jwxtGet(session, '/pyfa/topyfamx');
  return parseJwxtTrainingProgram(requireBody(res, '/pyfa/topyfamx'));
}

export async function fetchJwxtTrainingPlanExecution(
  session: SessionContext,
  select = '',
): Promise<JwxtTrainingPlanCourse[]> {
  const res = select
    ? await jwxtPostForm(session, '/pyfa/pyfa_query', { select })
    : await jwxtGet(session, '/pyfa/pyfa_query');
  return parseJwxtTrainingPlanExecution(requireBody(res, '/pyfa/pyfa_query'));
}

export async function fetchJwxtGradeQueryOptions(
  session: SessionContext,
): Promise<JwxtGradeQueryOptions> {
  const queryRes = await jwxtGet(session, '/kscj/cjcx_query');
  const queryHtml = requireBody(queryRes, '/kscj/cjcx_query');
  let frameHtml: string | undefined;
  try {
    const frameRes = await jwxtGet(session, '/kscj/cjcx_frm');
    if (frameRes.statusCode >= 200 && frameRes.statusCode < 300) {
      frameHtml = frameRes.body;
    }
  } catch {
    // Frame HTML is only used to discover the default semester.
  }
  return parseJwxtGradeQueryOptions(queryHtml, frameHtml);
}

export async function fetchJwxtGrades(
  session: SessionContext,
  filter: JwxtGradeFilter,
): Promise<JwxtGradeResult> {
  const fields: Record<string, string> = {
    kksj: filter.semester ?? '',
    kcxz: filter.courseNature ?? '',
    kcmc: filter.courseName ?? '',
    xsfs: filter.displayMode ?? 'all',
  };
  if (filter.showMakeupRetake) {
    fields.sfxsbcxq = '1';
  }
  const res = await jwxtPostForm(session, '/kscj/cjcx_list', fields);
  return parseJwxtGrades(requireBody(res, '/kscj/cjcx_list'));
}
