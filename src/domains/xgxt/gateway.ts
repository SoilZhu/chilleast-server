import { base64ToBytes } from '../../core/crypto';
import { CampusEndpoints } from '../../core/endpoints';
import { CampusError, NetworkFailureError, SessionExpiredError, UpstreamChangedError } from '../../core/errors';
import type { SessionContext } from '../../core/session';
import { exchangeCasTicket } from '../auth/gateway';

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
  attachment?: { base64: string; filename?: string },
): Promise<unknown> {
  await ensureXgxtSession(session);
  const url = `${XGXT_BASE}/content/student/leave/apply_stu?_t_s_=${Date.now()}`;
  let data: unknown;
  if (attachment?.base64) {
    const bytes = base64ToBytes(attachment.base64);
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) {
      form.append(k, v);
    }
    form.append(
      'pathFile',
      new Blob([bytes.buffer as ArrayBuffer], { type: 'application/octet-stream' }),
      attachment.filename || 'attachment',
    );
    const cookieHeader = session.cookieJar.cookieHeaderFor(new URL(url));
    const res = await fetch(url, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        ...(cookieHeader ? { Cookie: cookieHeader } : {}),
        'X-Requested-With': 'XMLHttpRequest',
        Referer: CampusEndpoints.xgxtWapUrl,
      },
      body: form,
      signal: AbortSignal.timeout(25_000),
    });
    if (res.status === 302 || res.status === 401) {
      throw new SessionExpiredError('学工系统登录已过期，请重新登录');
    }
    if (!res.ok) {
      throw new NetworkFailureError(`学工系统请求失败: HTTP ${res.status}`);
    }
    try {
      data = await res.json();
    } catch {
      throw new UpstreamChangedError('学工系统返回非 JSON 响应');
    }
  } else {
    data = await xgxtRequest(session, 'POST', `/content/student/leave/apply_stu?_t_s_=${Date.now()}`, {
      form: fields,
      retryOnRedirect: false,
    });
  }
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    const map = data as Record<string, unknown>;
    if (map.result !== true) {
      const errors = Array.isArray(map.errorInfoList) ? map.errorInfoList : [];
      const msg = errors[0] != null ? String(errors[0]) : String(map.msg ?? '提交失败，请稍后重试');
      throw new CampusError(msg, 400, 'xgxt_submit_failed');
    }
  }
  return data;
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
  jgM = '',
): Promise<unknown> {
  const entries: Array<[string, string]> = [];
  for (const [k, v] of Object.entries(answers)) {
    if (Array.isArray(v)) {
      if (v.length === 0) {
        entries.push([k, '']);
      } else {
        for (const item of v) entries.push([k, String(item)]);
      }
    } else if (v != null) {
      entries.push([k, String(v)]);
    } else {
      entries.push([k, '']);
    }
  }
  if (!('ks_jgdm' in answers)) entries.push(['ks_jgdm', jgM]);
  if (!('wzDz' in answers)) entries.push(['wzDz', '']);
  if (!('wzZb' in answers)) entries.push(['wzZb', '']);
  if (!('wzLy' in answers)) entries.push(['wzLy', '']);
  if (!('operationType' in answers)) entries.push(['operationType', '']);

  const res = await xgxtRequest(session, 'POST', `/content/fwk/wjdc/stu/ks_sj/submit?_t_s_=${Date.now()}`, {
    form: entries,
    retryOnRedirect: false,
  });
  if (res && typeof res === 'object' && !Array.isArray(res)) {
    const map = res as Record<string, unknown>;
    if (map.result !== true) {
      const errors = Array.isArray(map.errorInfoList) ? map.errorInfoList : [];
      const msg = errors[0] != null ? String(errors[0]) : String(map.msg ?? '提交失败，请稍后重试');
      throw new CampusError(msg, 400, 'xgxt_questionnaire_submit_failed');
    }
  }
  return res;
}
