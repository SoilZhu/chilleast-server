import { base64ToBytes, computeRelaxStamp, md5Hex } from '../../core/crypto';
import { CampusEndpoints } from '../../core/endpoints';
import { CampusError, NetworkFailureError, SessionExpiredError, UpstreamChangedError } from '../../core/errors';
import type { SessionContext } from '../../core/session';
import { exchangeCasTicket } from '../auth/gateway';

const REPAIRS_BASE = CampusEndpoints.repairsBaseUrl;

export interface RepairOrder {
  id: string;
  code: string;
  title: string;
  description: string;
  catalog: string;
  catalogId: string;
  status: string;
  statusId: string;
  createdAt: string | null;
  closedAt: string | null;
  department: string;
  applicant: string;
  applicantDepartment: string;
  phone: string;
  handler: string;
  handlerDepartment: string;
  handleResult: string;
  userResponse: string;
  score: number | null;
  supplement: string;
  priority: string;
  currentNode: string;
}

function stripHtmlTags(str: string): string {
  return str.replace(/<[^>]+>/g, '').trim();
}

function parseIsoOrNull(val: unknown): string | null {
  if (val == null || val === '') return null;
  if (typeof val === 'number') {
    return new Date(val).toISOString();
  }
  const s = String(val).trim();
  const num = Number(s);
  if (!Number.isNaN(num) && num > 1000000000000) {
    return new Date(num).toISOString();
  }
  const d = Date.parse(s);
  return Number.isNaN(d) ? null : new Date(d).toISOString();
}

function parseFlowStatus(raw: unknown): { status: string; statusId: string } {
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    return {
      status: String(obj.display_name ?? obj.name ?? obj.label ?? ''),
      statusId: String(obj.id ?? obj.code ?? ''),
    };
  }
  const s = String(raw ?? '');
  return { status: s, statusId: s };
}

function normalizeCatalogName(name: string): string {
  if (name === '业务系统故障') return '业务系统报修';
  if (name === '校园网络故障报修') return '校园网络报修';
  return name;
}

export function parseRepairOrderItem(raw: Record<string, unknown>): RepairOrder {
  const { status, statusId } = parseFlowStatus(raw.flow_status);
  const catalogObj =
    raw.service_catalog && typeof raw.service_catalog === 'object'
      ? (raw.service_catalog as Record<string, unknown>)
      : null;
  const typeObj =
    raw.type && typeof raw.type === 'object'
      ? (raw.type as Record<string, unknown>)
      : null;
  const processObj =
    raw.process && typeof raw.process === 'object'
      ? (raw.process as Record<string, unknown>)
      : null;
  const applyUser =
    raw.apply_user && typeof raw.apply_user === 'object'
      ? (raw.apply_user as Record<string, unknown>)
      : null;

  const rawCatalog = String(catalogObj?.display_name ?? catalogObj?.name ?? raw.catalog ?? '');

  return {
    id: String(raw.id ?? ''),
    code: String(raw.code ?? ''),
    title: String(raw.dynamic_title ?? raw.title ?? ''),
    description: stripHtmlTags(String(raw.apply_description ?? raw.description ?? '')),
    catalog: normalizeCatalogName(rawCatalog),
    catalogId: String(catalogObj?.id ?? raw.catalogId ?? ''),
    status,
    statusId,
    createdAt: parseIsoOrNull(raw.create_time ?? raw.start_time),
    closedAt: parseIsoOrNull(raw.close_time ?? raw.end_time ?? raw.finish_time ?? raw.closed_at),
    department: String(processObj?.display_name ?? typeObj?.display_name ?? raw.department ?? ''),
    applicant: String(applyUser?.name ?? ''),
    applicantDepartment: String(applyUser?.department ?? ''),
    phone: String(raw.phone ?? ''),
    handler: String(raw.handler ?? ''),
    handlerDepartment: String(raw.handlerDepartment ?? ''),
    handleResult: String(raw.handle_result ?? raw.handleResult ?? ''),
    userResponse: String(raw.user_response ?? raw.userResponse ?? ''),
    score: raw.score != null ? Number(raw.score) : null,
    supplement: String(raw.supplement ?? ''),
    priority: String(raw.priority ?? ''),
    currentNode: String(raw.node_name ?? raw.currentNode ?? ''),
  };
}

export function parseRepairOrdersResponse(json: Record<string, unknown>): { orders: RepairOrder[] } {
  const result = (json.result ?? json.data ?? json) as Record<string, unknown>;
  const list = Array.isArray(result.data)
    ? result.data
    : Array.isArray(result.list)
      ? result.list
      : Array.isArray(result)
        ? result
        : [];
  return {
    orders: list
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map(parseRepairOrderItem),
  };
}

export function computeRepairStamp(body: string, nowMs = Date.now()): string {
  const hexTs = nowMs.toString(16);
  const sig = md5Hex(`jsonrpc: ${body}`);
  return `${sig}${hexTs}`;
}

export interface RepairChoice {
  id: string;
  label: string;
  raw?: Record<string, unknown>;
}

const REFERENCE_PAGE_SIZE = 100;
const LOOKUP_PAGE_SIZE = 50;

function resolveTotalPage(result: unknown, pageSize: number, currentCount: number): number {
  if (result && typeof result === 'object' && !Array.isArray(result)) {
    const map = result as Record<string, unknown>;
    const explicit = Number(map.totalPage ?? map.totalPages ?? map.pages ?? 0);
    if (Number.isFinite(explicit) && explicit > 0) return Math.floor(explicit);
    const total = Number(map.total ?? map.totalCount ?? map.count ?? 0);
    if (Number.isFinite(total) && total > 0 && pageSize > 0) {
      return Math.ceil(total / pageSize);
    }
  }
  return currentCount >= pageSize ? 2 : 1;
}

function parseRepairChoices(result: unknown): RepairChoice[] {
  const rawList = Array.isArray(result)
    ? result
    : result && typeof result === 'object'
      ? ((result as Record<string, unknown>).data ??
          (result as Record<string, unknown>).list ??
          (result as Record<string, unknown>).records ??
          [])
      : [];
  if (!Array.isArray(rawList)) return [];
  const choices: RepairChoice[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const id = String(obj.id ?? obj.value ?? obj.key ?? obj.code ?? '').trim();
    const label = String(
      obj.display_name ?? obj.displayName ?? obj.name ?? obj.label ?? obj.text ?? id,
    ).trim();
    if (!id && !label) continue;
    choices.push({ id: id || label, label: label || id, raw: obj });
  }
  return choices;
}

async function fetchAllPagedChoices(
  fetchPage: (pageIndex: number) => Promise<unknown>,
  pageSize: number,
): Promise<RepairChoice[]> {
  const firstResult = await fetchPage(1);
  const merged: RepairChoice[] = [];
  const seenIds = new Set<string>();
  const addChoices = (items: RepairChoice[]) => {
    for (const c of items) {
      if (!seenIds.has(c.id)) {
        seenIds.add(c.id);
        merged.push(c);
      }
    }
  };
  const firstChoices = parseRepairChoices(firstResult);
  addChoices(firstChoices);
  const totalPage = resolveTotalPage(firstResult, pageSize, firstChoices.length);
  for (let page = 2; page <= totalPage; page++) {
    const pageResult = await fetchPage(page);
    const pageChoices = parseRepairChoices(pageResult);
    if (pageChoices.length === 0) break;
    addChoices(pageChoices);
  }
  return merged;
}

export async function fetchRepairReferences(
  session: SessionContext,
  type: string,
  query = '',
): Promise<RepairChoice[]> {
  try {
    return await fetchAllPagedChoices(
      async (pageIndex) => {
        const res = await repairRpc(session, '/v2/cmdb/ci/page', [
          type,
          {
            pageSize: REFERENCE_PAGE_SIZE,
            pageIndex,
            orders: [
              { name: 'display_name', type: 'asc' },
              { name: 'id', type: 'asc' },
            ],
            filter: { query },
          },
        ]);
        return res.result;
      },
      REFERENCE_PAGE_SIZE,
    );
  } catch {
    try {
      const res = await repairRpc(session, '/v2/cmdb/ci/list', [
        type,
        {
          attributes: ['id', 'display_name', 'name'],
          orders: [{ name: 'display_name', type: 'asc' }],
          filter: {},
        },
      ]);
      return parseRepairChoices(res.result);
    } catch {
      return [];
    }
  }
}

export async function fetchRepairLookups(
  session: SessionContext,
  type: string,
  parentId?: string,
): Promise<RepairChoice[]> {
  const andList: Record<string, unknown>[] = [{ name: 'type', operator: '=', value: type }];
  if (parentId) {
    andList.push({ name: 'parent_id', operator: '=', value: parentId });
  }
  try {
    return await fetchAllPagedChoices(
      async (pageIndex) => {
        const res = await repairRpc(session, '/v2/cmdb/meta/lookup/page', [
          {
            orders: [{ name: 'index', type: 'asc' }],
            filter: { attribute: { and: andList }, query: '' },
            pageSize: LOOKUP_PAGE_SIZE,
            pageIndex,
          },
        ]);
        return res.result;
      },
      LOOKUP_PAGE_SIZE,
    );
  } catch {
    return [];
  }
}

async function ensureRepairSession(session: SessionContext, force = false): Promise<void> {
  if (!force && session.cookieJar.getCookieValue('JSESSIONID', 'bxpt.hunau.edu.cn')) return;
  await exchangeCasTicket(session.http, {
    serviceUri: CampusEndpoints.repairsCasUrl,
    expectedHost: 'bxpt.hunau.edu.cn',
  });
}

async function repairRpc(
  session: SessionContext,
  method: string,
  params: unknown,
  isRetry = false,
): Promise<Record<string, unknown>> {
  await ensureRepairSession(session, isRetry);
  const payloadObj = { jsonrpc: '2.0', method, id: '1', params: params ?? null };
  const payload = JSON.stringify(payloadObj);
  const now = Date.now();
  const stamp = computeRelaxStamp(payloadObj, now);

  const res = await session.http.request(
    'POST',
    `${REPAIRS_BASE}/relax/mobile/rpc?p=${encodeURIComponent(method)}&t=${now}`,
    {
      headers: {
        'Content-Type': 'application/json',
        Origin: REPAIRS_BASE,
        Referer: CampusEndpoints.repairsIndexUrl,
        'X-Requested-With': 'XMLHttpRequest',
        'X-User-Lang': 'zh-CN',
        'X-SR-A': stamp,
        Accept: '*/*',
      },
      body: payload,
    },
  );

  if (
    res.statusCode === 401 ||
    res.statusCode === 403 ||
    res.statusCode === 302 ||
    res.finalUri.hostname === 'sso.hunau.edu.cn' ||
    res.body.includes('cas/login')
  ) {
    if (!isRetry) return repairRpc(session, method, params, true);
    if (res.statusCode === 403) {
      throw new CampusError('报修平台拒绝访问 (HTTP 403)', 403, 'forbidden');
    }
    throw new SessionExpiredError('报修平台登录已过期');
  }
  if (res.statusCode !== 200) {
    throw new NetworkFailureError(`报修平台请求失败: HTTP ${res.statusCode}`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(res.body);
  } catch {
    try {
      const decoded = new TextDecoder().decode(base64ToBytes(res.body.trim()));
      parsed = JSON.parse(decoded);
    } catch {
      if (!isRetry && res.body.includes('<html')) {
        return repairRpc(session, method, params, true);
      }
      throw new UpstreamChangedError('报修平台返回非 JSON 响应');
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new UpstreamChangedError('报修平台响应格式异常');
  }
  const map = parsed as Record<string, unknown>;
  if (map.error != null) {
    const err = map.error as Record<string, unknown> | string;
    const errCode =
      typeof err === 'object' && err !== null && err.code != null ? String(err.code) : undefined;
    const msg =
      typeof err === 'object' && err !== null
        ? String(err.message ?? err.data ?? '')
        : String(err);
    const isUnauth =
      errCode === '401' ||
      errCode === '403' ||
      ['未登录', 'not login', '未授权', '会话已过期', '会话已失效'].some((k) => msg.includes(k));
    if (isUnauth) {
      if (!isRetry) return repairRpc(session, method, params, true);
      throw new SessionExpiredError(msg ? `报修服务异常: ${msg}` : '报修会话已过期，请重新登录');
    }
    throw new CampusError(msg ? `报修服务异常: ${msg}` : '报修平台暂时不可用', 400, errCode ?? 'repair_error');
  }
  return map;
}

export async function callRepairRpc(
  session: SessionContext,
  method: string,
  params: unknown,
): Promise<{ result: unknown }> {
  const res = await repairRpc(session, method, params);
  return { result: res.result ?? null };
}

export async function fetchRepairImage(
  session: SessionContext,
  imageUrl: string,
): Promise<{ bytes: Uint8Array; contentType: string } | null> {
  const parsed = new URL(imageUrl);
  if (parsed.hostname !== 'bxpt.hunau.edu.cn') {
    throw new CampusError('非法的报修图片地址', 400, 'bad_request');
  }
  await ensureRepairSession(session);
  const res = await session.http.get(imageUrl, {
    headers: {
      Referer: CampusEndpoints.repairsIndexUrl,
    },
  });
  const ct = res.headers.get('content-type') ?? '';
  if (
    res.statusCode !== 200 ||
    res.rawBytes.length === 0 ||
    (ct && !ct.toLowerCase().startsWith('image/') && !ct.toLowerCase().startsWith('application/octet-stream'))
  ) {
    return null;
  }
  return { bytes: res.rawBytes, contentType: ct || 'image/jpeg' };
}

export async function fetchRepairCatalogs(session: SessionContext): Promise<unknown> {
  const res = await repairRpc(session, '/v2/service/catalog/list', [{}]);
  return res.result ?? res;
}

export async function fetchRepairOrders(
  session: SessionContext,
  opts: { ongoing?: boolean; isDraft?: boolean; pageIndex?: number; pageSize?: number },
): Promise<RepairOrder[]> {
  const ongoing = opts.ongoing ?? true;
  const isDraft = opts.isDraft ?? false;
  const method = isDraft
    ? '/v2/workorder/data/officePage'
    : ongoing
      ? '/v2/service/portal/workorderData/ongoingPage'
      : '/v2/service/portal/workorderData/finishPage';

  const res = await repairRpc(session, method, [
    {
      pageIndex: opts.pageIndex ?? 1,
      pageSize: opts.pageSize ?? 10,
    },
  ]);
  return parseRepairOrdersResponse(res).orders;
}

export async function fetchRepairDetail(session: SessionContext, id: string): Promise<RepairOrder> {
  const res = await repairRpc(session, '/v2/workorder/data/detail', [{ id }]);
  const result = (res.result ?? res.data ?? res) as Record<string, unknown>;
  return parseRepairOrderItem(result);
}

export async function submitRepairOrder(
  session: SessionContext,
  body: Record<string, unknown>,
): Promise<unknown> {
  const method = body.isDraft ? '/v2/workorder/data/saveDraft' : '/v2/workorder/data/submit';
  const res = await repairRpc(session, method, [body]);
  return res.result ?? res;
}

export async function cancelRepairOrder(
  session: SessionContext,
  body: Record<string, unknown>,
): Promise<unknown> {
  const res = await repairRpc(session, '/v2/workorder/data/cancel', [body]);
  return res.result ?? res;
}

export async function uploadRepairAttachment(
  session: SessionContext,
  params: {
    instanceId: string;
    fieldName: string;
    fileName: string;
    contentBase64: string;
    realName?: string;
    uid?: string;
  },
  isRetry = false,
): Promise<Record<string, unknown>> {
  await ensureRepairSession(session, isRetry);

  const bytes = base64ToBytes(params.contentBase64);
  const instance = `${params.instanceId}-${params.fieldName}`;
  const form = new FormData();
  form.append(
    'uploadFile',
    new Blob([bytes.buffer as ArrayBuffer], { type: 'application/octet-stream' }),
    params.fileName,
  );
  form.append('fileName', 'uploadFile');
  form.append('subsystem', 'eui');
  form.append('instance', instance);

  const tm = Date.now();
  const targetUrl = `${REPAIRS_BASE}/relax/mobile/rpc?tm=${tm}&method=/v2/file/upload`;
  const cookieHeader = session.cookieJar.cookieHeaderFor(new URL(targetUrl));

  const res = await fetch(targetUrl, {
    method: 'POST',
    headers: {
      ...(cookieHeader ? { Cookie: cookieHeader } : {}),
      Origin: REPAIRS_BASE,
      Referer: `${REPAIRS_BASE}/relax/mobile/index.html`,
      'X-Requested-With': 'XMLHttpRequest',
      'User-Agent': CampusEndpoints.defaultMobileUserAgent,
    },
    body: form,
    signal: AbortSignal.timeout(25_000),
  });

  const text = await res.text();
  if (res.status === 401 || res.status === 302 || text.includes('cas/login') || text.includes('<html')) {
    if (!isRetry) return uploadRepairAttachment(session, params, true);
    throw new SessionExpiredError('报修会话已过期，请重新登录');
  }
  if (!res.ok) {
    throw new NetworkFailureError(`上传附件失败: HTTP ${res.status}`);
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new UpstreamChangedError('上传附件失败，服务器未返回有效 JSON');
  }

  if (parsed.error != null) {
    const err = parsed.error as Record<string, unknown> | string;
    const msg =
      typeof err === 'object' && err !== null
        ? String(err.message ?? err.data ?? '')
        : String(err);
    throw new UpstreamChangedError(msg ? `上传附件失败: ${msg}` : '上传附件失败，服务器返回错误');
  }

  // Best-effort CMDB CI & relation log matching chilleast_core behavior.
  try {
    const attachmentId = String(parsed.id ?? '');
    const attachmentName = String(parsed.fileName ?? params.fileName);
    const user = params.realName?.trim() || '用户';
    const uid = params.uid?.trim() || '';
    if (attachmentId) {
      const logRes = await repairRpc(session, '/v2/cmdb/ci/create', [
        {
          type: '737fb2a0-a9a5-41fd-b36f-d32d604e2128',
          create_user: uid,
          description: `${user}在“开始“节点，上传附件$$"${attachmentName}"$$<<rpc?method=/v2/file/download&id=${attachmentId}>>`,
        },
      ]);
      const ciId = logRes.result ?? logRes;
      if (ciId != null && ciId !== '') {
        await repairRpc(session, '/v2/cmdb/relation/create', [
          {
            type: '42e2bb1d-2d74-4cc7-a53b-ba5413b14792',
            source: params.instanceId,
            destination: String(ciId),
          },
        ]);
      }
    }
  } catch {
    // Non-fatal
  }

  return parsed;
}

export async function deleteRepairAttachment(
  session: SessionContext,
  fileId: string,
): Promise<unknown> {
  const res = await repairRpc(session, '/v2/file/deleteById', [fileId]);
  return res.result ?? res;
}
