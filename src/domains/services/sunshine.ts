import { parse as parseHtml } from 'node-html-parser';
import { CampusEndpoints } from '../../core/endpoints';
import { BadRequestError, NetworkFailureError, SessionExpiredError, UpstreamChangedError } from '../../core/errors';
import { decodeGbkBytes, encodeGbkForm } from '../../core/gbk';
import type { SessionContext } from '../../core/session';

const SUN_BASE = CampusEndpoints.sunBaseUrl;
const SUN_OAUTH_URL =
  'https://sso.hunau.edu.cn/cas/oauth2.0/authorize?response_type=code&client_secret=trusfort&client_id=yg1000002&redirect_uri=http://sun.hunau.edu.cn/OAuthLogin.aspx';

const COMPOUND_SURNAMES = [
  '欧阳', '太史', '端木', '上官', '司马', '东方', '独孤', '南宫', '万俟', '闻人',
  '夏侯', '诸葛', '尉迟', '公羊', '赫连', '澹台', '皇甫', '宗政', '濮阳', '公冶',
  '太叔', '申屠', '公孙', '慕容', '仲孙', '钟离', '长孙', '宇文', '司徒', '鲜于',
  '司空', '闾丘', '子车', '亓官', '司寇', '巫马', '公西', '颛孙', '壤驷', '公良',
  '漆雕', '乐正', '宰父', '谷梁', '拓跋', '夹谷', '轩辕', '令狐', '段干', '百里',
  '呼延', '东郭', '南门', '羊舌', '微生', '公户', '公玉', '公仪', '梁丘', '公仲',
  '公上', '公门', '公山', '公坚', '左丘', '公伯', '西门', '公祖', '第五', '公乘',
  '贯丘', '公皙', '南荣', '东里', '东宫', '仲长', '子书', '子桑', '即墨', '达奚',
  '褚师',
];

export function extractSurname(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return '';
  for (const compound of COMPOUND_SURNAMES) {
    if (trimmed.startsWith(compound)) return compound;
  }
  return trimmed.slice(0, 1);
}

export interface SunshineLetter {
  id: string;
  title: string;
  department: string;
  type: string;
  date: string;
  status: string;
}

export interface SunshineTicketDetail {
  id: string;
  title: string;
  submitter: string;
  rawSubmitter: string;
  expectedDepartment: string;
  handlingDepartment: string;
  finishTime: string;
  jieTime: string;
  wanTime: string;
  status: string;
  content: string;
  remark: string;
  type: string;
  sex: string;
}

export function parseSunshineLettersJson(data: unknown): SunshineLetter[] {
  const list = Array.isArray(data)
    ? data
    : data && typeof data === 'object' && Array.isArray((data as Record<string, unknown>).rows)
      ? ((data as Record<string, unknown>).rows as unknown[])
      : data && typeof data === 'object' && Array.isArray((data as Record<string, unknown>).data)
        ? ((data as Record<string, unknown>).data as unknown[])
        : [];
  return list
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => {
      const rawDate = String(item.AddTime ?? item.date ?? item.createTime ?? '');
      return {
        id: String(item.ID ?? item.id ?? item.letterId ?? ''),
        title: String(item.Title ?? item.title ?? ''),
        department: String(item.CirDepName ?? item.department ?? item.deptName ?? ''),
        type: String(item.bTypeName ?? item.type ?? item.letterType ?? ''),
        date: rawDate.length >= 10 ? rawDate.slice(0, 10) : rawDate,
        status: String(item.Status ?? item.status ?? ''),
      };
    });
}

export function parseSunshineTicketDetailJson(raw: Record<string, unknown>): SunshineTicketDetail {
  const rows = Array.isArray(raw.rows) ? raw.rows : null;
  const item = (
    rows && rows[0] && typeof rows[0] === 'object'
      ? rows[0]
      : raw.data && typeof raw.data === 'object'
        ? raw.data
        : raw
  ) as Record<string, unknown>;
  const rawSubmitter = String(item.LinkName ?? item.rawSubmitter ?? item.submitter ?? item.name ?? '');
  const submitter = extractSurname(rawSubmitter);
  return {
    id: String(item.ID ?? item.id ?? ''),
    title: String(item.Title ?? item.title ?? ''),
    submitter,
    rawSubmitter,
    expectedDepartment: String(item.DepName ?? item.expectedDepartment ?? item.expectDept ?? ''),
    handlingDepartment: String(item.CirDepName ?? item.handlingDepartment ?? item.handleDept ?? ''),
    finishTime: String(item.FinishTime ?? item.finishTime ?? item.WanTime ?? item.wanTime ?? ''),
    jieTime: String(item.JieTime ?? item.jieTime ?? ''),
    wanTime: String(item.WanTime ?? item.wanTime ?? item.FinishTime ?? item.finishTime ?? ''),
    status: String(item.Status ?? item.status ?? ''),
    content: String(item.Content ?? item.content ?? ''),
    remark: String(item.Remark ?? item.remark ?? item.reply ?? ''),
    type: String(item.bTypeName ?? item.type ?? ''),
    sex: String(item.Sex ?? item.sex ?? ''),
  };
}

export function parseSunshineFormHtml(html: string): {
  departments: string[];
  identity?: string;
} {
  const doc = parseHtml(html);
  const departments = doc
    .querySelectorAll('select[name="department"] option, select#department option')
    .map((o) => o.text.trim())
    .filter((t) => t && !t.includes('请选择'));
  const identity =
    doc.querySelector('input[name="identity"]')?.getAttribute('value')?.trim() ?? undefined;
  return { departments, identity };
}

export function parseSunshineIdentityHtml(html: string): {
  cardCode: string;
  name: string;
  phone: string;
  email: string;
} | null {
  const doc = parseHtml(html);
  const val = (id: string) => doc.getElementById(id)?.getAttribute('value')?.trim() ?? '';
  const cardCode = val('h_CardCode');
  const name = val('UserName');
  if (!cardCode || !name) return null;
  return {
    cardCode,
    name,
    phone: val('telPhone'),
    email: val('email'),
  };
}

async function ensureSunshineSession(session: SessionContext, force = false): Promise<void> {
  if (!force && session.cookieJar.getCookieValue('ASP.NET_SessionId', 'sun.hunau.edu.cn')) return;
  const res = await session.http.get(SUN_OAUTH_URL, {
    followRedirects: true,
    maxRedirects: 10,
  });
  if (res.finalUri.hostname === 'sso.hunau.edu.cn' && res.body.includes('cas/login')) {
    throw new SessionExpiredError('阳光服务统一认证已过期，请重新登录');
  }
}

async function sunGetGbk(session: SessionContext, path: string): Promise<string> {
  await ensureSunshineSession(session);
  let res = await session.http.get(`${SUN_BASE}${path}`, {
    decodeBody: decodeGbkBytes,
  });
  if (res.finalUri.hostname === 'sso.hunau.edu.cn' || res.body.includes('cas/login')) {
    await ensureSunshineSession(session, true);
    res = await session.http.get(`${SUN_BASE}${path}`, { decodeBody: decodeGbkBytes });
    if (res.finalUri.hostname === 'sso.hunau.edu.cn') {
      throw new SessionExpiredError('阳光服务登录已过期');
    }
  }
  if (res.statusCode !== 200) {
    throw new NetworkFailureError(`阳光服务请求失败: HTTP ${res.statusCode}`);
  }
  return res.body;
}

async function sunPostGbk(
  session: SessionContext,
  path: string,
  form: Record<string, string>,
  isRetry = false,
  refererPath = '/form.aspx?type=2',
): Promise<string> {
  await ensureSunshineSession(session, isRetry);
  const body = Object.entries(form)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
  const res = await session.http.request('POST', `${SUN_BASE}${path}`, {
    followRedirects: false,
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Referer: `${SUN_BASE}${refererPath}`,
    },
    body,
    decodeBody: decodeGbkBytes,
  });
  if (
    res.statusCode === 302 ||
    res.finalUri.hostname === 'sso.hunau.edu.cn' ||
    res.body.includes('cas/login')
  ) {
    if (!isRetry) return sunPostGbk(session, path, form, true, refererPath);
    throw new SessionExpiredError('阳光服务登录已过期');
  }
  if (res.statusCode !== 200) {
    throw new NetworkFailureError(`阳光服务请求失败: HTTP ${res.statusCode}`);
  }
  return res.body;
}

export async function fetchSunshineStatistics(session: SessionContext): Promise<{
  total: string;
  processing: string;
  completed: string;
}> {
  const raw = await sunPostGbk(session, '/AJAX/index.ashx?AFlag=Statistics', {});
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new UpstreamChangedError('阳光服务统计响应格式异常');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new UpstreamChangedError('阳光服务统计响应格式异常');
  }
  const obj = parsed as Record<string, unknown>;
  return {
    total: String(obj.TCount ?? obj.total ?? '0'),
    processing: String(obj.ZCount ?? obj.processing ?? '0'),
    completed: String(obj.YCount ?? obj.completed ?? '0'),
  };
}

export async function fetchSunshineDepartments(session: SessionContext) {
  const [formHtml, raw] = await Promise.all([
    sunGetGbk(session, '/form.aspx?type=2').catch(() => ''),
    sunPostGbk(session, '/AJAX/form.ashx', { AFlag: 'LoadCompany' }),
  ]);
  const identity = formHtml ? parseSunshineIdentityHtml(formHtml) : null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const rows = Array.isArray(parsed.rows)
      ? parsed.rows
      : Array.isArray(parsed.data)
        ? parsed.data
        : Array.isArray(parsed)
          ? parsed
          : [];
    return { departments: rows, identity };
  } catch {
    return formHtml ? { ...parseSunshineFormHtml(formHtml), identity } : { departments: [], identity };
  }
}

export async function fetchSunshineLetters(session: SessionContext) {
  const raw = await sunPostGbk(session, '/AJAX/index.ashx', { AFlag: 'Suggestion' });
  try {
    return parseSunshineLettersJson(JSON.parse(raw));
  } catch {
    throw new UpstreamChangedError('阳光服务列表响应格式异常');
  }
}

export async function fetchSunshineCompletedLetters(
  session: SessionContext,
  params: { pageIndex?: number; pageSize?: number },
): Promise<{
  total: number;
  pageIndex: number;
  pageSize: number;
  items: SunshineLetter[];
}> {
  const pageIndex = params.pageIndex ?? 1;
  const pageSize = params.pageSize ?? 20;
  if (!Number.isInteger(pageIndex) || pageIndex < 1 || pageIndex > 1_000_000) {
    throw new BadRequestError('pageIndex 参数无效', 'bad_request');
  }
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 1000) {
    throw new BadRequestError('pageSize 参数无效', 'bad_request');
  }

  const raw = await sunPostGbk(
    session,
    `/AJAX/form.ashx?AFlag=SuggestList&pageSize=${pageSize}&pageIndex=${pageIndex}`,
    {},
    false,
    '/listsuggest.aspx',
  );
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new UpstreamChangedError('阳光服务返回的数据格式异常');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new UpstreamChangedError('阳光服务返回的数据格式异常');
  }
  const obj = parsed as Record<string, unknown>;
  const rawList = obj.items ?? obj.rows;
  if (!Array.isArray(rawList) || rawList.some((row) => !row || typeof row !== 'object')) {
    throw new UpstreamChangedError('阳光服务返回的数据格式异常');
  }
  const items = parseSunshineLettersJson(obj);
  const parsedTotal = Number.parseInt(String(obj.total ?? ''), 10);
  const parsedPageIndex = Number.parseInt(String(obj.pageIndex ?? ''), 10);
  const parsedPageSize = Number.parseInt(String(obj.pageSize ?? ''), 10);
  return {
    total: Number.isNaN(parsedTotal) ? items.length : parsedTotal,
    pageIndex: Number.isNaN(parsedPageIndex) ? pageIndex : parsedPageIndex,
    pageSize: Number.isNaN(parsedPageSize) ? pageSize : parsedPageSize,
    items,
  };
}

export async function fetchSunshineMyTickets(
  session: SessionContext,
): Promise<SunshineTicketDetail[]> {
  let formHtml = await sunGetGbk(session, '/form.aspx?type=2');
  let identity = parseSunshineIdentityHtml(formHtml);
  if (!identity) {
    await ensureSunshineSession(session, true);
    formHtml = await sunGetGbk(session, '/form.aspx?type=2');
    identity = parseSunshineIdentityHtml(formHtml);
  }
  if (!identity) {
    throw new SessionExpiredError('阳光服务登录已失效，请重新登录后重试');
  }

  const raw = await sunPostGbk(
    session,
    '/AJAX/index.ashx?AFlag=MySuggestion',
    { cardcode: identity.cardCode },
    false,
    '/mysuggest.aspx',
  );
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new UpstreamChangedError('阳光服务返回的数据格式异常');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new UpstreamChangedError('阳光服务返回的数据格式异常');
  }
  const rows = (parsed as Record<string, unknown>).rows;
  if (!Array.isArray(rows) || rows.some((row) => !row || typeof row !== 'object')) {
    throw new UpstreamChangedError('阳光服务返回的数据格式异常');
  }
  return rows.map((row) => parseSunshineTicketDetailJson(row as Record<string, unknown>));
}

export async function fetchSunshineDetail(session: SessionContext, id: string) {
  const raw = await sunPostGbk(session, '/AJAX/form.ashx', { AFlag: 'Detail', ID: id });
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const rows = Array.isArray(parsed.rows) ? parsed.rows : Array.isArray(parsed) ? parsed : [parsed];
    const first = (rows[0] ?? parsed) as Record<string, unknown>;
    return parseSunshineTicketDetailJson(first);
  } catch {
    throw new UpstreamChangedError('阳光服务详情响应格式异常');
  }
}

export async function submitSunshineAppeal(
  session: SessionContext,
  fields: Record<string, string>,
): Promise<{ result: string; success: boolean }> {
  if (!fields.title || !fields.content) {
    throw new BadRequestError('标题和内容不能为空', 'bad_request');
  }
  await ensureSunshineSession(session);

  let username = fields.username ?? '';
  let cardCode = fields.CardCode ?? fields.cardCode ?? '';
  if (!username || !cardCode) {
    const formHtml = await sunGetGbk(session, '/form.aspx?type=2').catch(() => '');
    const identity = formHtml ? parseSunshineIdentityHtml(formHtml) : null;
    if (identity) {
      username ||= identity.name;
      cardCode ||= identity.cardCode;
    }
  }

  const depid = fields.depid ?? fields.deptId ?? '';
  let depname = fields.depname ?? fields.deptName ?? '';
  if (depid && !depname) {
    const rawDepts = await sunPostGbk(session, '/AJAX/form.ashx', { AFlag: 'LoadCompany' }).catch(() => '');
    try {
      const parsed = JSON.parse(rawDepts) as Record<string, unknown>;
      const rows = Array.isArray(parsed.rows) ? parsed.rows : Array.isArray(parsed.data) ? parsed.data : [];
      const match = rows.find(
        (r) => r && typeof r === 'object' && String((r as Record<string, unknown>).Company_code ?? (r as Record<string, unknown>).code ?? '') === depid,
      ) as Record<string, unknown> | undefined;
      if (match) {
        depname = String(match.Company_name ?? match.name ?? '');
      }
    } catch {
      // ignore
    }
  }

  const upstreamFields: Record<string, string> = {
    type1: fields.type1 ?? fields.type ?? '',
    depid,
    depname,
    title: fields.title.trim(),
    content: fields.content.trim(),
    username,
    telphone: (fields.telphone ?? fields.phone ?? '').trim(),
    email: (fields.email ?? '').trim(),
    finishtime: fields.finishtime ?? fields.finishTime ?? '',
    captchas: fields.captchas ?? '',
    CardCode: cardCode,
  };
  const body = encodeGbkForm(upstreamFields);
  const res = await session.http.request('POST', `${SUN_BASE}/AJAX/form.ashx?AFlag=insert`, {
    followRedirects: false,
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded; charset=gb2312',
      Referer: `${SUN_BASE}/form.aspx?type=2`,
    },
    body,
    decodeBody: decodeGbkBytes,
  });
  if (res.statusCode >= 400) {
    throw new NetworkFailureError(`阳光服务提交失败: HTTP ${res.statusCode}`);
  }
  const trimmed = res.body.trim();
  const result = ['1', '2', 'errer'].includes(trimmed) ? trimmed : 'unknown';
  return { result, success: result === '1' };
}
