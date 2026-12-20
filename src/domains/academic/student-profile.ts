import { CampusEndpoints } from '../../core/endpoints';
import { CampusError, NetworkFailureError, SessionExpiredError, UpstreamChangedError } from '../../core/errors';
import type { SessionContext } from '../../core/session';
import { getYdjwxtToken } from '../auth/gateway';
import { isYdjwxtAuthError } from './parser';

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

export interface StudentProfileModel {
  studentId: string;
  name: string;
  gender: string;
  dateBirth: string;
  className: string;
  majorName: string;
  academy: string;
  trainingLevel: string;
  inGrade: string;
}

export async function fetchStudentProfile(session: SessionContext): Promise<StudentProfileModel> {
  return _fetchStudentProfileInternal(session, false);
}

async function _fetchStudentProfileInternal(
  session: SessionContext,
  isRetry: boolean,
): Promise<StudentProfileModel> {
  const token = await getYdjwxtToken(session, isRetry);
  const url = `${CampusEndpoints.ydjwxtBaseUrl}/njwhd/student/my`;
  const res = await session.http.postJson(url, '', {
    headers: ydjwxtHeaders(token),
    idempotent: true,
  });

  if (res.statusCode === 401 || res.statusCode === 403) {
    if (!isRetry) {
      return _fetchStudentProfileInternal(session, true);
    }
    throw new SessionExpiredError('获取个人信息：登录已过期');
  }
  if (res.statusCode !== 200) {
    throw new NetworkFailureError(`获取个人信息失败: HTTP ${res.statusCode}`);
  }

  let json: unknown;
  try {
    json = JSON.parse(res.body);
  } catch {
    throw new UpstreamChangedError('获取个人信息返回非 JSON 响应');
  }

  if (!json || typeof json !== 'object' || Array.isArray(json)) {
    throw new UpstreamChangedError('获取个人信息返回结构异常');
  }

  const map = json as Record<string, unknown>;
  const code = map.code != null ? String(map.code) : undefined;
  const msg = (map.Msg ?? map.msg) != null ? String(map.Msg ?? map.msg) : undefined;

  if (code !== undefined && code !== '1') {
    if (!isRetry && isYdjwxtAuthError(code, msg)) {
      return _fetchStudentProfileInternal(session, true);
    }
    throw new CampusError(msg ?? '获取个人信息失败', 502, 'upstream_changed');
  }

  const data = map.data;
  let item: Record<string, unknown> | null = null;
  if (Array.isArray(data)) {
    for (const entry of data) {
      if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
        item = entry as Record<string, unknown>;
        break;
      }
    }
  } else if (data && typeof data === 'object') {
    item = data as Record<string, unknown>;
  }

  if (!item) {
    throw new UpstreamChangedError('移动教务个人信息返回为空');
  }

  const readField = (key: string) => item![key]?.toString().trim() ?? '';

  const studentId = readField('studentID');
  const name = readField('name');
  if (!studentId && !name) {
    throw new UpstreamChangedError('移动教务个人信息缺少学号与姓名');
  }

  return {
    studentId,
    name,
    gender: readField('gender'),
    dateBirth: readField('dateBirth'),
    className: readField('className'),
    majorName: readField('majorName'),
    academy: readField('academy'),
    trainingLevel: readField('trainingLevel'),
    inGrade: readField('inGrade'),
  };
}
