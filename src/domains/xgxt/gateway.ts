import { CampusEndpoints } from '../../core/endpoints';
import { NetworkFailureError, SessionExpiredError, UpstreamChangedError } from '../../core/errors';
import type { SessionContext } from '../../core/session';
import { exchangeCasTicket } from '../auth/gateway';
import { parseLeaveRecordsJson, type LeaveRecord } from './parser';

const XGXT_BASE = CampusEndpoints.xgxtBaseUrl;

async function ensureXgxtSession(session: SessionContext, force = false): Promise<void> {
  if (!force && session.cookieJar.getCookieValue('JSESSIONID', 'xgxt.hunau.edu.cn')) return;
  await exchangeCasTicket(session.http, {
    serviceUri: CampusEndpoints.xgxtCasUrl,
    expectedHost: 'xgxt.hunau.edu.cn',
  });
}

async function xgxtRequest(
  session: SessionContext,
  method: 'GET' | 'POST',
  path: string,
  options?: { form?: Record<string, string> | Array<[string, string]>; retryOnRedirect?: boolean; isRetry?: boolean },
): Promise<unknown> {
  await ensureXgxtSession(session, options?.isRetry ?? false);
  const url = `${XGXT_BASE}${path}`;
  const res =
    method === 'POST'
      ? await session.http.postForm(url, options?.form ?? {}, {
          followRedirects: false,
          headers: {
            'X-Requested-With': 'XMLHttpRequest',
            Referer: CampusEndpoints.xgxtWapUrl,
          },
        })
      : await session.http.get(url, {
          followRedirects: false,
          headers: {
            'X-Requested-With': 'XMLHttpRequest',
            Referer: CampusEndpoints.xgxtWapUrl,
          },
        });

  if (res.statusCode === 302 || res.statusCode === 401) {
    if (options?.retryOnRedirect && !options.isRetry) {
      return xgxtRequest(session, method, path, { ...options, isRetry: true });
    }
    throw new SessionExpiredError('学工系统登录已过期，请重新登录');
  }
  if (res.statusCode !== 200) {
    throw new NetworkFailureError(`学工系统请求失败: HTTP ${res.statusCode}`);
  }
  try {
    return JSON.parse(res.body);
  } catch {
    throw new UpstreamChangedError('学工系统返回非 JSON 响应');
  }
}

export async function fetchLeaveList(session: SessionContext): Promise<unknown[]> {
  const qs = new URLSearchParams({
    bSortable_0: 'false',
    bSortable_1: 'false',
    iSortingCols: '1',
    iDisplayStart: '0',
    iDisplayLength: '50',
    iSortCol_0: '3',
    sSortDir_0: 'desc',
    _t_s_: String(Date.now()),
  });
  const data = (await xgxtRequest(session, 'GET', `/content/tabledata/student/leave/apply_stu?${qs}`, {
    retryOnRedirect: true,
  })) as Record<string, unknown>;
  return Array.isArray(data.aaData) ? data.aaData : [];
}

export async function fetchLeaveDetail(session: SessionContext, id: string): Promise<unknown> {
  return xgxtRequest(
    session,
    'GET',
    `/content/student/leave/apply_stu/${encodeURIComponent(id)}?_t_s_=${Date.now()}`,
    {
      retryOnRedirect: true,
    },
  );
}

export async function fetchLeaveTypes(session: SessionContext): Promise<unknown> {
  const ts = String(Date.now());
  const [types, regions] = await Promise.all([
    xgxtRequest(session, 'GET', `/content/json/selects?name=MsDict&paramValue=DM_SF_QJLX&_t_s_=${ts}`, {
      retryOnRedirect: true,
    }),
    xgxtRequest(session, 'GET', `/content/json/selects/wap/ssx?xian_allow_empty=0&_t_s_=${ts}`, {
      retryOnRedirect: true,
    }).catch(() => []),
  ]);
  return { types, regions };
}

export async function calculateLeaveDuration(
  session: SessionContext,
  start: string,
  end: string,
): Promise<unknown> {
  const qs = new URLSearchParams({
    kssj: start,
    jssj: end,
    _t_s_: String(Date.now()),
  });
  return xgxtRequest(session, 'GET', `/content/student/leave/calculate?${qs}`, {
    retryOnRedirect: true,
  });
}

export async function submitLeave(
  session: SessionContext,
  fields: Record<string, string>,
): Promise<unknown> {
  return xgxtRequest(session, 'POST', '/content/student/leave/apply_stu', {
    form: fields,
    retryOnRedirect: false,
  });
}

export async function deleteLeave(session: SessionContext, id: string): Promise<unknown> {
  return xgxtRequest(session, 'POST', `/content/student/leave/apply_stu/del?_t_s_=${Date.now()}`, {
    form: { dm: id },
    retryOnRedirect: false,
  });
}

export async function fetchQuestionnaires(session: SessionContext): Promise<unknown> {
  const qs = new URLSearchParams({
    bSortable_0: 'false',
    bSortable_1: 'false',
    iSortingCols: '1',
    iDisplayStart: '0',
    iDisplayLength: '50',
    iSortCol_0: '3',
    sSortDir_0: 'desc',
    _t_s_: String(Date.now()),
  });
  const data = (await xgxtRequest(session, 'GET', `/content/tabledata/fwk/wjdc/stu/xs_wjdc?${qs}`, {
    retryOnRedirect: true,
  })) as Record<string, unknown>;
  return Array.isArray(data.aaData) ? data.aaData : [];
}

export async function fetchQuestionnaireDetail(session: SessionContext, id: string): Promise<unknown> {
  const qs = new URLSearchParams({
    tasktime: id,
    busType: '',
    _t_s_: String(Date.now()),
  });
  return xgxtRequest(session, 'GET', `/content/json/fwk/wjdc/stu/ks_sj/sjvo?${qs}`, {
    retryOnRedirect: true,
  });
}

export async function submitQuestionnaire(
  session: SessionContext,
  answers: Record<string, unknown>,
): Promise<unknown> {
  const entries: Array<[string, string]> = [];
  for (const [k, v] of Object.entries(answers)) {
    if (Array.isArray(v)) {
      for (const item of v) entries.push([k, String(item)]);
    } else if (v != null) {
      entries.push([k, String(v)]);
    }
  }
  return xgxtRequest(session, 'POST', '/content/fwk/wjdc/stu/ks_sj/submit', {
    form: entries,
    retryOnRedirect: false,
  });
}
