import { CampusEndpoints } from '../../core/endpoints';
import { CampusError, NetworkFailureError, SessionExpiredError, UpstreamChangedError } from '../../core/errors';
import type { SessionContext } from '../../core/session';
import { getYdjwxtToken } from '../auth/gateway';
import {
  extractFirstWeekMonday,
  isYdjwxtAuthError,
  mergeWeeks,
  parseClassroomsJson,
  parseExamDetailHtml,
  parseExamListHtml,
  parseScoreList,
  parseSemesterList,
  parseStudentProfileData,
  parseWeekJson,
  type ClassroomModel,
  type CourseModel,
  type ScoreModel,
  type SemesterModel,
  type StudentProfile,
} from './parser';

function ydjwxtHeaders(token: string): Record<string, string> {
  return {
    token,
    'User-Agent': CampusEndpoints.chaoxingUserAgent,
    Referer: 'https://ydjwxt.hunau.edu.cn/hnnydx/',
    Accept: 'application/json, text/plain, */*',
    Origin: 'https://ydjwxt.hunau.edu.cn',
    'Content-Type': 'application/json',
  };
}

async function ydjwxtPost<T>(
  session: SessionContext,
  url: string,
  actionLabel: string,
  options?: { body?: unknown; isRetry?: boolean },
): Promise<Record<string, unknown>> {
  const token = await getYdjwxtToken(session, options?.isRetry ?? false);
  const res = await session.http.postJson(url, options?.body ?? '', {
    headers: ydjwxtHeaders(token),
    idempotent: true,
  });
  if (res.statusCode === 401 || res.statusCode === 403) {
    if (!options?.isRetry) {
      return ydjwxtPost<T>(session, url, actionLabel, { ...options, isRetry: true });
    }
    throw new SessionExpiredError(`${actionLabel}：登录已过期`);
  }
  if (res.statusCode !== 200) {
    throw new NetworkFailureError(`${actionLabel}失败: HTTP ${res.statusCode}`);
  }
  let json: unknown;
  try {
    json = JSON.parse(res.body);
  } catch {
    throw new UpstreamChangedError(`${actionLabel}返回非 JSON 响应`);
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) {
    throw new UpstreamChangedError(`${actionLabel}返回结构异常`);
  }
  const map = json as Record<string, unknown>;
  const code = map.code != null ? String(map.code) : undefined;
  const msg = (map.Msg ?? map.msg) != null ? String(map.Msg ?? map.msg) : undefined;

  if (code !== undefined && code !== '1' && isYdjwxtAuthError(code, msg)) {
    if (!options?.isRetry) {
      return ydjwxtPost<T>(session, url, actionLabel, { ...options, isRetry: true });
    }
    throw new SessionExpiredError(msg ?? `${actionLabel}：Token 已失效`);
  }
  return map;
}

export async function fetchTimetable(
  session: SessionContext,
  options?: { week?: number; maxWeeks?: number; raw?: boolean },
): Promise<{ courses: CourseModel[]; firstWeekMonday: string | null; raw?: Record<string, unknown> }> {
  if (options?.week) {
    const map = await ydjwxtPost(
      session,
      `${CampusEndpoints.ydjwxtBaseUrl}/njwhd/student/curriculum?week=${options.week}&kbjcmsid=`,
      `获取第 ${options.week} 周课表`,
    );
    return {
      courses: parseWeekJson(map),
      firstWeekMonday: extractFirstWeekMonday(map),
      ...(options.raw ? { raw: map } : {}),
    };
  }

  const maxWeeks = options?.maxWeeks ?? 20;
  const weeks = Array.from({ length: maxWeeks }, (_, i) => i + 1);
  // Ensure token is warm before fanning out
  await getYdjwxtToken(session);

  const results = await Promise.all(
    weeks.map((w) =>
      ydjwxtPost(
        session,
        `${CampusEndpoints.ydjwxtBaseUrl}/njwhd/student/curriculum?week=${w}&kbjcmsid=`,
        `获取第 ${w} 周课表`,
      ),
    ),
  );

  let firstWeekMonday: string | null = null;
  const allWeeks: CourseModel[][] = [];
  for (const map of results) {
    firstWeekMonday ??= extractFirstWeekMonday(map);
    allWeeks.push(parseWeekJson(map));
  }

  return {
    courses: mergeWeeks(allWeeks),
    firstWeekMonday,
  };
}

export async function fetchSemesters(session: SessionContext): Promise<SemesterModel[]> {
  const map = await ydjwxtPost(
    session,
    `${CampusEndpoints.ydjwxtBaseUrl}/njwhd/semesterList`,
    '获取学期列表',
  );
  if (String(map.code ?? '') !== '1') {
    throw new CampusError(String(map.Msg ?? '获取学期列表失败'), 502, 'upstream_changed');
  }
  return parseSemesterList(Array.isArray(map.data) ? map.data : []);
}

export async function fetchScores(session: SessionContext, semesterId: string): Promise<ScoreModel[]> {
  const url = `${CampusEndpoints.ydjwxtBaseUrl}/njwhd/student/termGPA?semester=${encodeURIComponent(semesterId)}&type=1`;
  const map = await ydjwxtPost(session, url, '获取成绩');
  if (String(map.code ?? '') !== '1') {
    throw new CampusError(String(map.Msg ?? '获取成绩失败'), 502, 'upstream_changed');
  }
  return parseScoreList(Array.isArray(map.data) ? map.data : []);
}

export async function fetchClassroomOptions(session: SessionContext, campusId = ''): Promise<Record<string, unknown>> {
  await getYdjwxtToken(session);
  const base = `${CampusEndpoints.ydjwxtBaseUrl}/njwhd`;
  const [dateRange, nodes, campuses, buildings, roomTypes] = await Promise.all([
    ydjwxtPost(session, `${base}/getGgjxzlDate`, '获取教学周历范围'),
    ydjwxtPost(session, `${base}/nodeLIst`, '获取节次列表'),
    ydjwxtPost(session, `${base}/campusList`, '获取校区列表'),
    ydjwxtPost(session, `${base}/tchBuildingList?xqid=${encodeURIComponent(campusId)}`, '获取教学楼列表'),
    ydjwxtPost(session, `${base}/getzzdzdb?table=zzdjslx`, '获取教室类型列表'),
  ]);
  return {
    dateRange: Array.isArray(dateRange.data) ? dateRange.data[0] ?? null : null,
    nodes: Array.isArray(nodes.data) ? nodes.data : [],
    campuses: Array.isArray(campuses.data) ? campuses.data : [],
    buildings: Array.isArray(buildings.data) ? buildings.data : [],
    roomTypes: Array.isArray(roomTypes.data) ? roomTypes.data : [],
  };
}

export async function queryClassrooms(
  session: SessionContext,
  params: { date: string; nodeId: string; buildingId?: string; roomTypeCode?: string },
): Promise<ClassroomModel[]> {
  const url = new URL(`${CampusEndpoints.ydjwxtBaseUrl}/njwhd/student/getIdleClassroom`);
  url.searchParams.set('date', params.date);
  url.searchParams.set('nodeId', params.nodeId);
  if (params.buildingId) url.searchParams.set('buildingId', params.buildingId);
  if (params.roomTypeCode) url.searchParams.set('fjxsjdm', params.roomTypeCode);

  const map = await ydjwxtPost(session, url.toString(), '查询空教室');
  if (String(map.code ?? '') !== '1') {
    throw new CampusError(String(map.Msg ?? '查询空教室失败'), 502, 'upstream_changed');
  }
  return parseClassroomsJson(map);
}

export async function fetchStudentProfile(session: SessionContext): Promise<StudentProfile> {
  const map = await ydjwxtPost(
    session,
    `${CampusEndpoints.ydjwxtBaseUrl}/njwhd/student/my`,
    '获取个人信息',
  );
  if (String(map.code ?? '') !== '1') {
    throw new CampusError(
      String(map.Msg ?? map.msg ?? '获取个人信息失败'),
      400,
      String(map.code ?? 'error'),
    );
  }
  return parseStudentProfileData(map.data);
}

export async function fetchExams(session: SessionContext): Promise<Array<Record<string, unknown>>> {
  const examListUrl = 'https://mooc1-api.chaoxing.com/exam-ans/exam/phone/examcode';
  const examMobileUA =
    'Mozilla/5.0 (Linux; Android 16; MEIZU 20 Build/BQ2A.251110.001-BP2A.250605.031.A3; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/155.0.8059.43 Mobile Safari/537.36 (schild:94342b5e107aeed65313b309549c3a02) (device:MEIZU 20) Language/zh_CN com.chaoxing.mobile/ChaoXingStudy_3_7.0.4_android_phone_10995_342 (@Kalimdor)_66634f1642df476caf21e176ce4751ba';
  const examListHeaders: Record<string, string> = {
    'Upgrade-Insecure-Requests': '1',
    'User-Agent': examMobileUA,
    Accept:
      'text/html,application/xhtml+xml,application/xml;q=0.9,image/jxl,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7',
    'accept-language': 'zh_CN',
    'X-Requested-With': 'com.chaoxing.mobile',
    'Sec-Fetch-Site': 'none',
    'Sec-Fetch-Mode': 'navigate',
    'Sec-Fetch-User': '?1',
    'Sec-Fetch-Dest': 'document',
    'sec-ch-ua': '"Android WebView";v="155", "Chromium";v="155", "Not(A:Brand";v="24"',
    'sec-ch-ua-mobile': '?1',
    'sec-ch-ua-platform': '"Android"',
  };
  const examDetailHeaders: Record<string, string> = {
    ...examListHeaders,
    Referer: examListUrl,
    'Sec-Fetch-Site': 'same-origin',
  };
  const res = await session.http.get(examListUrl, {
    headers: examListHeaders,
  });
  if (res.finalUri.toString().includes('antispider') || res.statusCode === 202) {
    throw new CampusError('触发了超星安全验证', 502, 'antispider');
  }
  if (res.statusCode !== 200) {
    throw new NetworkFailureError(`获取考试列表失败: HTTP ${res.statusCode}`);
  }
  const items = parseExamListHtml(res.body);
  const resolved = await Promise.all(
    items.map(async (item) => {
      try {
        const detailRes = await session.http.get(item.dataUrl, {
          referer: examListUrl,
          headers: examDetailHeaders,
        });
        const detail = detailRes.statusCode === 200 ? parseExamDetailHtml(detailRes.body) : null;
        return {
          ...item,
          detailUrl: item.dataUrl,
          startTime: detail?.startTime ?? null,
          endTime: detail?.endTime ?? null,
          allTimes: detail?.allTimes ?? [],
          rawTimeStrs: detail?.rawTimeStrs ?? [],
          studentName: detail?.studentName ?? null,
          studentId: detail?.studentId ?? null,
          detail,
        };
      } catch {
        return {
          ...item,
          detailUrl: item.dataUrl,
          startTime: null,
          endTime: null,
          allTimes: [],
          rawTimeStrs: [],
          studentName: null,
          studentId: null,
          detail: null,
        };
      }
    }),
  );
  return resolved;
}

export { fetchStudentProfile, type StudentProfileModel } from './student-profile';
