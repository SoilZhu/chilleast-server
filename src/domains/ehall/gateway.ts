import { EhallRpcClient } from '../../core/ehall-rpc';
import { CampusError } from '../../core/errors';
import type { SessionContext } from '../../core/session';

export const EHALL_WORK_ORDER_TYPE_ID = '37ea4a70-af77-4c1a-9422-7582afc0de41';
export const EHALL_ROOT_DEPARTMENT_ID = 'c6457916-26b6-4318-bb27-57f8f77ab80e';
export const EHALL_EMAIL_APPLY_CATALOG_ID = '8431e774-642a-11ea-885f-93c5bc182ae4';
export const EHALL_UNDERGRADUATE_LEAVE_CATALOG_ID = '6854e782-e24e-11ec-803c-f7395cb47cfc';

export type EhallOrderStatus = 'ongoing' | 'finished' | 'draft';

export interface EhallIconAttachment {
  id: string;
  fileName: string;
  url: string;
}

export interface EhallPage<T> {
  data: T[];
  pageIndex: number;
  pageSize: number;
  totalPage: number;
  totalRecord: number;
}

export interface EhallFormComponent {
  name: string;
  displayName: string;
  editor: string;
  referenceType: string;
  raw: Record<string, unknown>;
}

export interface EhallSubmitResult {
  success: boolean;
  message: string;
  fieldErrors: string[];
}

export function parseIconAttachment(raw: unknown): EhallIconAttachment | null {
  if (!raw) return null;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      return parseIconAttachment(JSON.parse(trimmed));
    } catch {
      return { id: trimmed, fileName: '', url: '' };
    }
  }
  if (Array.isArray(raw)) {
    return raw.length > 0 ? parseIconAttachment(raw[0]) : null;
  }
  if (typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const id = String(obj.id ?? obj.fileId ?? '');
    const fileName = String(obj.fileName ?? obj.name ?? '');
    const url = String(obj.url ?? obj.path ?? '');
    if (!id && !url) return null;
    return { id, fileName, url };
  }
  return null;
}

function parseIntOr(v: unknown, fallback: number): number {
  if (typeof v === 'number' && Number.isFinite(v)) return Math.trunc(v);
  const parsed = Number.parseInt(String(v ?? ''), 10);
  return Number.isNaN(parsed) ? fallback : parsed;
}

export function parseConstructDataComponents(constructData: unknown): EhallFormComponent[] {
  if (constructData == null) return [];
  let decoded: unknown = constructData;
  if (typeof constructData === 'string') {
    try {
      decoded = JSON.parse(constructData);
    } catch {
      return [];
    }
  }
  if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) return [];
  const comps = (decoded as Record<string, unknown>).components;
  if (!Array.isArray(comps)) return [];
  return comps
    .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === 'object' && !Array.isArray(e)))
    .map((raw) => ({
      name: String(raw.name ?? raw.field ?? '').trim(),
      displayName: String(raw.display_name ?? raw.label ?? raw.title ?? raw.name ?? '').trim(),
      editor: String(raw.editor ?? raw.type ?? '').trim(),
      referenceType: String(raw.reference_type ?? raw.referenceType ?? raw.reference ?? raw.lookup_type ?? '').trim(),
      raw,
    }));
}

export function parseConstructDataRelationship(
  constructData: unknown,
): Record<string, Record<string, string>> {
  if (constructData == null) return {};
  let decoded: unknown = constructData;
  if (typeof constructData === 'string') {
    try {
      decoded = JSON.parse(constructData);
    } catch {
      return {};
    }
  }
  if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) return {};
  const raw = (decoded as Record<string, unknown>).relationship;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: Record<string, Record<string, string>> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
    const inner: Record<string, string> = {};
    for (const [target, sourceAttr] of Object.entries(val as Record<string, unknown>)) {
      const src = sourceAttr == null ? '' : String(sourceAttr);
      if (target && src) inner[target] = src;
    }
    if (Object.keys(inner).length > 0) result[key] = inner;
  }
  return result;
}

export function extractEhallValidationMessages(validate: unknown): string[] {
  const messages: string[] = [];
  if (!validate || typeof validate !== 'object' || Array.isArray(validate)) {
    return messages;
  }
  const v = validate as Record<string, unknown>;
  for (const key of ['form', 'fields'] as const) {
    const issues = v[key];
    if (!Array.isArray(issues)) continue;
    for (const issue of issues) {
      if (!issue || typeof issue !== 'object') continue;
      const obj = issue as Record<string, unknown>;
      const msg = String(obj.message ?? obj.display_name ?? '').trim();
      if (msg) messages.push(msg);
    }
  }
  return messages;
}

export function parseEhallSubmitResult(result: unknown): EhallSubmitResult {
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    return {
      success: false,
      message: '提交返回格式异常，请稍后重试',
      fieldErrors: [],
    };
  }
  const map = result as Record<string, unknown>;
  if (map.state === true) {
    return {
      success: true,
      message: '申请已提交，可在「我的办件」中查看进度',
      fieldErrors: [],
    };
  }
  const messages = extractEhallValidationMessages(map.validate);
  return {
    success: false,
    message: messages.length > 0 ? messages.join('\n') : '提交未通过校验，请检查填写内容',
    fieldErrors: messages,
  };
}

function parsePage<T extends Record<string, unknown>>(
  raw: unknown,
  transform: (item: Record<string, unknown>) => T = (item) => item as T,
): EhallPage<T> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { data: [], pageIndex: 1, pageSize: 20, totalPage: 0, totalRecord: 0 };
  }
  const map = raw as Record<string, unknown>;
  const rawData = map.data;
  const items = Array.isArray(rawData)
    ? rawData
        .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === 'object' && !Array.isArray(e)))
        .map(transform)
    : [];
  return {
    data: items,
    pageIndex: parseIntOr(map.pageIndex, 1),
    pageSize: parseIntOr(map.pageSize, 20),
    totalPage: parseIntOr(map.totalPage, 0),
    totalRecord: parseIntOr(map.totalRecord, items.length),
  };
}

function normalizeServiceItem(item: Record<string, unknown>): Record<string, unknown> {
  return {
    ...item,
    iconAttachment: parseIconAttachment(item.iconAttachment ?? item.icon_attachment ?? item.icon),
  };
}

function normalizeOrderItem(item: Record<string, unknown>): Record<string, unknown> {
  const serviceCatalog =
    item.service_catalog && typeof item.service_catalog === 'object' && !Array.isArray(item.service_catalog)
      ? normalizeServiceItem(item.service_catalog as Record<string, unknown>)
      : item.service_catalog;
  return {
    ...item,
    ...(serviceCatalog !== undefined ? { service_catalog: serviceCatalog } : {}),
    iconAttachment: parseIconAttachment(
      item.iconAttachment ??
        item.icon_attachment ??
        item.icon ??
        (serviceCatalog && typeof serviceCatalog === 'object'
          ? (serviceCatalog as Record<string, unknown>).iconAttachment
          : null),
    ),
  };
}

function normalizeServiceList(result: unknown): Record<string, unknown>[] {
  const list = Array.isArray(result)
    ? result
    : result && typeof result === 'object'
      ? ((result as Record<string, unknown>).data ??
          (result as Record<string, unknown>).list ??
          [])
      : [];
  if (!Array.isArray(list)) return [];
  return list
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map(normalizeServiceItem);
}

function buildInitialValues(params: {
  recordId: string;
  recordType: string;
  auth: Record<string, unknown>;
  components: EhallFormComponent[];
  relationship: Record<string, Record<string, string>>;
  resolvedLabels: Record<string, string>;
}): Record<string, unknown> {
  const { recordId, recordType, auth, components, relationship, resolvedLabels } = params;
  const userId = String(auth.id ?? '');
  const name = String(auth.display_name ?? auth.name ?? '');
  const account = String(auth.account ?? auth.code ?? '');
  const mobile = String(auth.mobile_phone ?? auth.phone ?? '');
  const dept = auth.department ?? auth.xy;
  const deptObj = dept && typeof dept === 'object' && !Array.isArray(dept)
    ? (dept as Record<string, unknown>)
    : null;
  const deptId = deptObj ? String(deptObj.id ?? '') : '';

  const values: Record<string, unknown> = {
    id: recordId,
    type: recordType,
    source: 'mobile',
  };

  let applyUserField = 'apply_user';
  for (const c of components) {
    if (!c.name) continue;
    if (c.editor === 'applyuser' || c.name === 'apply_user') {
      applyUserField = c.name;
      values[c.name] = userId;
    } else if (c.name === 'xm' && name) {
      values[c.name] = name;
    } else if (c.name === 'xgh' && account) {
      values[c.name] = account;
    } else if (c.name === 'mobile_phone' && mobile) {
      values[c.name] = mobile;
    } else if (c.name === 'bumen' && deptId) {
      values[c.name] = deptId;
      const deptName = String(deptObj?.display_name ?? deptObj?.name ?? '').trim();
      if (deptName) resolvedLabels[c.name] = deptName;
    } else if (c.editor !== 'group' && c.editor !== 'label') {
      values[c.name] = null;
    }
  }

  // Metadata-driven prefill from `constructData.relationship`.
  const applyMappings = relationship[applyUserField] ?? {};
  for (const [targetField, sourceAttr] of Object.entries(applyMappings)) {
    const raw = auth[sourceAttr];
    if (raw == null) continue;
    if (typeof raw === 'object' && !Array.isArray(raw)) {
      const obj = raw as Record<string, unknown>;
      const id = String(obj.id ?? '');
      const label = String(obj.display_name ?? obj.name ?? '').trim();
      if (id) values[targetField] = id;
      if (label) resolvedLabels[targetField] = label;
    } else {
      const text = String(raw);
      if (text) values[targetField] = raw;
    }
  }

  return values;
}

export function createEhallClient(session: SessionContext): EhallRpcClient {
  return new EhallRpcClient(session);
}

export async function ehallEnsureSession(
  session: SessionContext,
  forceRefresh = false,
): Promise<Record<string, unknown>> {
  return createEhallClient(session).ensureSession(forceRefresh);
}

export async function ehallFetchIndexCount(session: SessionContext): Promise<unknown> {
  return createEhallClient(session).rpc('/v2/service/portal/hall/indexCount', []);
}

export async function ehallFetchHotServices(session: SessionContext): Promise<unknown[]> {
  const result = await createEhallClient(session).rpc('/v2/service/portal/business/listHot', []);
  return normalizeServiceList(result);
}

export async function ehallFetchClassifies(session: SessionContext): Promise<unknown[]> {
  const result = await createEhallClient(session).rpc(
    '/v2/service/portal/filterService/getFilterClassify',
    [],
  );
  return Array.isArray(result) ? result : [];
}

export async function ehallFetchDepartments(session: SessionContext): Promise<unknown[]> {
  const result = await createEhallClient(session).rpc(
    '/v2/service/portal/filterService/getFilterDepartment',
    [],
  );
  return Array.isArray(result) ? result : [];
}

async function fetchCatalogCard(
  client: EhallRpcClient,
  field: string,
  value: string,
): Promise<Record<string, unknown>[]> {
  const result = await client.rpc('/v2/service/portal/hall/getServiceCatalogCard', [
    {
      filter: {
        attribute: {
          and: [
            {
              simple: { name: field, operator: 'eq', value },
            },
          ],
        },
      },
      attributes: [],
    },
  ]);
  return normalizeServiceList(result);
}

export async function ehallFetchServices(
  session: SessionContext,
  opts?: { classifyId?: string; departmentId?: string },
): Promise<Record<string, unknown>[]> {
  const client = createEhallClient(session);
  const classifyId = opts?.classifyId?.trim();
  const departmentId = opts?.departmentId?.trim();
  if (!classifyId && !departmentId) {
    const classifies = await client.rpc('/v2/service/portal/filterService/getFilterClassify', []);
    if (!Array.isArray(classifies)) return [];
    const byId = new Map<string, Record<string, unknown>>();
    const lists = await Promise.all(
      classifies
        .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
        .map((c) => fetchCatalogCard(client, 'serviceclassify', String(c.id ?? ''))),
    );
    for (const list of lists) {
      for (const item of list) {
        const id = String(item.id ?? '');
        if (id) byId.set(id, item);
      }
    }
    return Array.from(byId.values());
  }
  if (classifyId) return fetchCatalogCard(client, 'serviceclassify', classifyId);
  return fetchCatalogCard(client, 'responsible_department', departmentId!);
}

export async function ehallHasPermission(
  session: SessionContext,
  serviceCatalogId: string,
): Promise<boolean> {
  const res = await createEhallClient(session).rpc('/v2/workorder/serviceitem/card/havePower', [
    serviceCatalogId,
  ]);
  return res === true;
}

export async function ehallFetchServiceDetail(
  session: SessionContext,
  serviceCatalogId: string,
): Promise<{ service: Record<string, unknown>; hasPermission: boolean; additionalLinks: unknown[] }> {
  const client = createEhallClient(session);
  const [catalogRaw, hasPowerRaw, additionalLinks] = await Promise.all([
    client.rpc('/v2/workorder/serviceitem/card/getMobileCatalogById', [serviceCatalogId]),
    client.rpc('/v2/workorder/serviceitem/card/havePower', [serviceCatalogId]),
    (async () => {
      try {
        const infos = await client.rpc('/v2/workorder/serviceIntroduce/getAdditionalInfos', [
          serviceCatalogId,
          [],
        ]);
        if (!Array.isArray(infos) || infos.length === 0) return [];
        const ids = infos
          .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === 'object'))
          .map((e) => String(e.id ?? ''))
          .filter(Boolean);
        if (ids.length === 0) return [];
        const content = await client.rpc(
          '/v2/workorder/serviceIntroduce/getAdditionalInfoContentList',
          [ids],
        );
        return Array.isArray(content) ? content : [];
      } catch {
        return [];
      }
    })(),
  ]);

  if (!catalogRaw || typeof catalogRaw !== 'object' || Array.isArray(catalogRaw)) {
    throw new CampusError('未找到该服务信息', 404, 'not_found');
  }
  return {
    service: normalizeServiceItem(catalogRaw as Record<string, unknown>),
    hasPermission: hasPowerRaw === true,
    additionalLinks,
  };
}

export async function ehallFetchOrders(
  session: SessionContext,
  opts: { status: EhallOrderStatus; pageIndex?: number; pageSize?: number; query?: string },
): Promise<EhallPage<Record<string, unknown>>> {
  const client = createEhallClient(session);
  const auth = await client.ensureSession();
  const userId = String(auth.id ?? '');

  let method: string;
  let orderBy: string;
  let attributes: string[];
  let filters: Record<string, unknown>[];

  switch (opts.status) {
    case 'ongoing':
      method = '/v2/service/portal/workorderData/ongoingPage';
      orderBy = 'start_time';
      attributes = [
        'id',
        'type',
        'code',
        'service_catalog',
        'apply_user',
        'apply_description',
        'flow_status',
        'create_time',
        'start_time',
        'process',
        'process_instance_id',
        'classify',
        'dynamic_title',
      ];
      filters = [
        { simple: { name: 'id', operator: 'in-lookup', value: ['0', '1'] } },
        {
          or: [
            { simple: { name: 'apply_user', operator: 'eq', value: userId } },
            { simple: { name: 'create_user', operator: 'eq', value: userId } },
          ],
        },
      ];
      break;
    case 'finished':
      method = '/v2/service/portal/workorderData/finishPage';
      orderBy = 'start_time';
      attributes = [
        'id',
        'type',
        'code',
        'node_id',
        'node_name',
        'service_catalog',
        'apply_description',
        'flow_status',
        'start_time',
        'create_time',
        'close_time',
        'process',
        'process_instance_id',
        'classify',
        'dynamic_title',
      ];
      filters = [
        {
          and: [
            {
              or: [
                { simple: { name: 'flow_status', operator: 'ne', value: 'NEW' } },
                { simple: { name: 'flow_status', operator: 'isnull' } },
              ],
            },
            { simple: { name: 'apply_user', operator: 'eq', value: userId } },
          ],
        },
        { simple: { name: 'close_time', operator: 'isnotnull' } },
      ];
      break;
    case 'draft':
      method = '/v2/workorder/data/officePage';
      orderBy = 'create_time';
      attributes = [
        'id',
        'type',
        'code',
        'service_catalog',
        'apply_user',
        'apply_description',
        'flow_status',
        'create_time',
        'classify',
        'dynamic_title',
        'start_time',
        'modify_time',
      ];
      filters = [
        { simple: { name: 'flow_status', operator: 'eq', value: 'NEW' } },
        { simple: { name: 'create_user', operator: 'eq', value: userId } },
      ];
      break;
  }

  const raw = await client.rpc(method, [
    EHALL_WORK_ORDER_TYPE_ID,
    {
      attributes,
      filter: {
        attribute: { and: filters },
        query: opts.query ?? '',
      },
      orders: [{ name: orderBy, type: 'desc' }],
      pageSize: opts.pageSize ?? 20,
      pageIndex: opts.pageIndex ?? 1,
    },
  ]);

  return parsePage(raw, normalizeOrderItem);
}

export async function ehallFetchOrderDetail(
  session: SessionContext,
  opts: { orderId: string; orderType: string; processInstanceId?: string },
): Promise<Record<string, unknown>> {
  const client = createEhallClient(session);
  const dataRaw = await client.rpc('/v2/workorder/data/getById', [opts.orderType, opts.orderId]);
  const data =
    dataRaw && typeof dataRaw === 'object' && !Array.isArray(dataRaw)
      ? (dataRaw as Record<string, unknown>)
      : {};
  const nodeRaw = await client.rpc('/v2/workorder/orderConfig/getNodeByOrder', [opts.orderId]);
  const nodeId = nodeRaw != null ? String(nodeRaw) : '';

  const procInstId = opts.processInstanceId || String(data.process_instance_id ?? '');
  const processRef = data.process;
  const processId =
    processRef && typeof processRef === 'object'
      ? String((processRef as Record<string, unknown>).id ?? '')
      : String(processRef ?? '');

  const catalogValue =
    data.service_catalog && typeof data.service_catalog === 'object' && !Array.isArray(data.service_catalog)
      ? (data.service_catalog as Record<string, unknown>).id
      : data.service_catalog;

  const [phases, activeLogs, detailFormRaw] = await Promise.all([
    procInstId
      ? client
          .rpc('/v2/workorder/processDefine/getProcessPhaseComponent', [
            procInstId,
            {
              filter: {
                attribute: {
                  and: processId
                    ? [{ simple: { name: 'process', operator: 'eq', value: processId } }]
                    : [],
                },
              },
            },
          ])
          .catch(() => [])
      : Promise.resolve([]),
    client.rpc('/v2/workorder/workorderactivelog/getActiveLog', [opts.orderId]).catch(() => []),
    client
      .rpc('/v2/workorder/view/form/getDetailFormConfig', [
        {
          id: opts.orderId,
          type: { id: opts.orderType },
          ...(catalogValue != null ? { service_catalog: catalogValue } : {}),
        },
      ])
      .catch(() => null),
  ]);

  let components: EhallFormComponent[] = [];
  if (Array.isArray(detailFormRaw) && detailFormRaw.length > 0 && detailFormRaw[0] && typeof detailFormRaw[0] === 'object') {
    components = parseConstructDataComponents((detailFormRaw[0] as Record<string, unknown>).constructData);
  } else if (detailFormRaw && typeof detailFormRaw === 'object' && !Array.isArray(detailFormRaw)) {
    components = parseConstructDataComponents((detailFormRaw as Record<string, unknown>).constructData);
  }

  const title = String(
    data.dynamic_title ??
      (data.service_catalog && typeof data.service_catalog === 'object'
        ? (data.service_catalog as Record<string, unknown>).display_name
        : '') ??
      '',
  ).trim();

  return {
    id: opts.orderId,
    type: opts.orderType,
    code: String(data.code ?? ''),
    title,
    data,
    nodeId,
    phases: Array.isArray(phases) ? phases : [],
    activeLogGroups: Array.isArray(activeLogs) ? activeLogs : [],
    components,
  };
}

export async function ehallExecuteFormRule(
  session: SessionContext,
  opts: {
    formId: string;
    triggerType: string;
    triggerParam: unknown;
    data: Record<string, unknown>;
  },
  existingClient?: EhallRpcClient,
): Promise<Record<string, unknown>> {
  const client = existingClient ?? createEhallClient(session);
  const result = await client.rpc('/v2/workorder/formRule/execute', [
    opts.formId,
    { type: opts.triggerType, param: opts.triggerParam },
    { data: opts.data },
  ]);
  if (result && typeof result === 'object' && !Array.isArray(result)) {
    return result as Record<string, unknown>;
  }
  return {};
}

export async function ehallFetchLookupOptions(
  session: SessionContext,
  lookupTypeId: string,
  pageSize = 50,
  existingClient?: EhallRpcClient,
): Promise<Record<string, unknown>[]> {
  const client = existingClient ?? createEhallClient(session);
  const result = await client.rpc('/v2/cmdb/meta/lookup/page', [
    {
      orders: [{ name: 'index', type: 'asc' }],
      filter: {
        attribute: {
          and: [{ simple: { name: 'lookup_type', operator: 'eq', value: lookupTypeId } }],
        },
      },
      pageSize,
      pageIndex: 1,
    },
  ]);
  if (result && typeof result === 'object' && !Array.isArray(result)) {
    const data = (result as Record<string, unknown>).data;
    if (Array.isArray(data)) {
      return data.filter((e): e is Record<string, unknown> => Boolean(e && typeof e === 'object'));
    }
  }
  return [];
}

export async function ehallFetchCiDisplayNames(
  session: SessionContext,
  ciTypeId: string,
  ids: string[],
  existingClient?: EhallRpcClient,
): Promise<Record<string, string>> {
  const cleanIds = Array.from(new Set(ids.map((id) => id.trim()).filter(Boolean)));
  if (!ciTypeId || cleanIds.length === 0) return {};
  const client = existingClient ?? createEhallClient(session);
  const result = await client.rpc('/v2/cmdb/ci/list', [
    ciTypeId,
    {
      filter: {
        attribute: {
          and: [{ simple: { name: 'id', operator: 'in', value: cleanIds } }],
        },
      },
    },
  ]);
  if (!Array.isArray(result)) return {};
  const map: Record<string, string> = {};
  for (const item of result) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const id = String(obj.id ?? '');
    const label = String(obj.display_name ?? obj.name ?? '').trim();
    if (id && label) map[id] = label;
  }
  return map;
}

export async function ehallFetchTreeChildren(
  session: SessionContext,
  ciTypeId: string,
  parentId: string,
): Promise<Record<string, unknown>[]> {
  const result = await createEhallClient(session).rpc('/v2/cmdb/ci/tree', [
    ciTypeId,
    {
      filter: {
        attribute: {
          and: [{ simple: { name: 'parent', operator: 'eq', value: parentId } }],
        },
      },
      orders: [{ name: 'index', type: 'asc' }],
    },
  ]);
  return Array.isArray(result)
    ? result.filter((e): e is Record<string, unknown> => Boolean(e && typeof e === 'object'))
    : [];
}

export async function ehallFetchUserCandidates(
  session: SessionContext,
  opts: {
    workOrderData: Record<string, unknown>;
    userScope: Record<string, unknown>;
    query?: string;
    pageIndex?: number;
    pageSize?: number;
  },
): Promise<EhallPage<Record<string, unknown>>> {
  const scope = opts.userScope;
  const normalizedScope = {
    deptRoles: scope.deptRoles ?? scope.deptroles ?? [],
    dynamicUsers: scope.dynamicUsers ?? { type: 'attributeName', value: [] },
    roles: scope.roles ?? { type: 'Role', value: [] },
    users: scope.users ?? { type: 'User', value: [] },
  };
  const result = await createEhallClient(session).rpc('/v2/workorder/orderConfig/getHandlerByDesc', [
    { workOrder: opts.workOrderData },
    normalizedScope,
    {
      filter: {
        query: opts.query ?? '',
        attribute: { and: [] },
      },
      orders: [{ name: 'display_name', type: 'desc' }],
      attributes: [
        'id',
        'name',
        'account',
        'display_name',
        'telephone',
        'mobile',
        'domain',
        'create_time',
        'department',
      ],
      totalPage: 0,
      totalRecord: 0,
      pageSize: opts.pageSize ?? 20,
      pageIndex: opts.pageIndex ?? 1,
    },
  ]);
  return parsePage(result);
}

export async function ehallListUploadedFiles(
  session: SessionContext,
  instance: string,
): Promise<Record<string, unknown>[]> {
  const result = await createEhallClient(session).rpc('/v2/file/list', [
    {
      filter: {
        attribute: {
          simple: { name: 'instance', operator: 'eq', value: instance },
        },
      },
      orders: [{ name: 'create_time', type: 'asc' }],
    },
  ]);
  return Array.isArray(result)
    ? result.filter((e): e is Record<string, unknown> => Boolean(e && typeof e === 'object'))
    : [];
}

export async function ehallUploadAttachment(
  session: SessionContext,
  opts: {
    instance: string;
    filename: string;
    bytes: Uint8Array;
    contentType?: string;
  },
): Promise<Record<string, unknown>> {
  return createEhallClient(session).uploadFile(opts);
}

export async function ehallDeleteAttachment(
  session: SessionContext,
  fileId: string,
): Promise<boolean> {
  const result = await createEhallClient(session).rpc('/v2/file/deleteById', [fileId]);
  return result === 1 || result === true || result === '1';
}

export async function ehallFetchFormTableSchema(
  session: SessionContext,
  childCiTypeId: string,
): Promise<EhallFormComponent[]> {
  const result = await createEhallClient(session).rpc('/v2/cmdb/ui/view/getByContext', [
    {
      filter: {
        attribute: {
          and: [
            { simple: { name: 'ci_type', operator: 'eq', value: childCiTypeId } },
            { simple: { name: 'view_type', operator: 'eq', value: 'form' } },
            {
              simple: {
                name: 'type',
                operator: 'eq',
                value: '9eba9745-e696-4dd7-88aa-947d3c6a897c',
              },
            },
          ],
        },
      },
    },
  ]);
  if (result && typeof result === 'object' && Array.isArray((result as Record<string, unknown>).children)) {
    for (const ch of (result as Record<string, unknown>).children as unknown[]) {
      if (ch && typeof ch === 'object') {
        const cfg = (ch as Record<string, unknown>).config;
        if (cfg && typeof cfg === 'object' && (cfg as Record<string, unknown>).constructData != null) {
          return parseConstructDataComponents((cfg as Record<string, unknown>).constructData);
        }
      }
    }
  }
  return [];
}

export async function ehallFetchFormTableRows(
  session: SessionContext,
  opts: { recordId: string; fieldName: string; relationTypeId: string },
): Promise<Record<string, unknown>[]> {
  const result = await createEhallClient(session).rpc('/v2/plugin/formtable/list', [
    opts.recordId,
    opts.fieldName,
    opts.relationTypeId,
  ]);
  return Array.isArray(result)
    ? result.filter((e): e is Record<string, unknown> => Boolean(e && typeof e === 'object'))
    : [];
}

export async function ehallSaveFormTableRows(
  session: SessionContext,
  opts: {
    recordType: string;
    recordId: string;
    tables: Record<string, Record<string, unknown>[]>;
  },
): Promise<Record<string, string[]>> {
  const result = await createEhallClient(session).rpc('/v2/plugin/formtable/save', [
    opts.recordType,
    opts.recordId,
    opts.tables,
  ]);
  if (!result || typeof result !== 'object' || Array.isArray(result)) return {};
  const saved: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(result as Record<string, unknown>)) {
    if (Array.isArray(v)) saved[k] = v.map((e) => String(e));
  }
  return saved;
}

export async function ehallSubmitDynamicForm(
  session: SessionContext,
  opts: {
    serviceCatalogId: string;
    formId: string;
    nodeId: string;
    recordId: string;
    recordType: string;
    actionId: string;
    payload: Record<string, unknown>;
  },
): Promise<EhallSubmitResult> {
  if (!opts.actionId) {
    return {
      success: false,
      message: '未找到可用的提交动作，请在网页版办理',
      fieldErrors: [],
    };
  }
  const mergedPayload: Record<string, unknown> = {
    ...opts.payload,
    id: opts.recordId,
    type: opts.recordType,
    source: 'mobile',
  };
  const result = await createEhallClient(session).rpc('/v2/workorder/action/executeWithValidate', [
    opts.actionId,
    [
      { id: opts.recordId, type: opts.recordType, node: opts.nodeId },
      mergedPayload,
      { service_catalog: opts.serviceCatalogId },
    ],
    [opts.formId],
  ]);
  return parseEhallSubmitResult(result);
}

export async function ehallLoadDynamicForm(
  session: SessionContext,
  serviceCatalogId: string,
): Promise<Record<string, unknown>> {
  const client = createEhallClient(session);
  const auth = await client.ensureSession();
  const hasPowerRaw = await client.rpc('/v2/workorder/serviceitem/card/havePower', [
    serviceCatalogId,
  ]);
  const nodeRaw = await client.rpc('/v2/workorder/orderConfig/getNodeByServiceCatalog', [
    serviceCatalogId,
  ]);
  const nodeId = nodeRaw != null ? String(nodeRaw) : '';

  let recordId: string;
  try {
    const serverId = await client.rpc('/v2/cmdb/ci/id', []);
    recordId =
      typeof serverId === 'string' && serverId ? serverId : EhallRpcClient.generateUuidV4();
  } catch {
    recordId = EhallRpcClient.generateUuidV4();
  }

  // Match chilleast_core: create_user is explicitly null.
  const formResult = await client.rpc('/v2/workorder/view/form/getNotRelationOrderForm', [
    serviceCatalogId,
    'apply',
    {
      create_user: null,
      id: recordId,
      service_catalog: serviceCatalogId,
    },
  ]);

  let formId = '';
  let recordType = '';
  let components: EhallFormComponent[] = [];
  let relationship: Record<string, Record<string, string>> = {};
  if (Array.isArray(formResult) && formResult.length > 0 && formResult[0] && typeof formResult[0] === 'object') {
    const first = formResult[0] as Record<string, unknown>;
    formId = String(first.widgetId ?? '');
    const ciType = first.ci_type;
    recordType =
      ciType && typeof ciType === 'object'
        ? String((ciType as Record<string, unknown>).id ?? '')
        : String(ciType ?? '');
    components = parseConstructDataComponents(first.constructData);
    relationship = parseConstructDataRelationship(first.constructData);
  }

  const actionsRaw = nodeId ? await client.rpc('/v2/workorder/action/list', [nodeId, '']) : [];
  const actions = Array.isArray(actionsRaw)
    ? actionsRaw.filter((e): e is Record<string, unknown> => Boolean(e && typeof e === 'object'))
    : [];
  const submitAction =
    actions.find((a) => String(a.display_name ?? '') === '提交' || String(a.name ?? '') === 'submit') ??
    actions[0] ??
    null;
  const submitActionId = submitAction ? String(submitAction.id ?? '') : '';

  const triggersRaw = formId
    ? await client.rpc('/v2/workorder/formRule/getTriggerList', [formId]).catch(() => [])
    : [];
  const triggers = Array.isArray(triggersRaw)
    ? triggersRaw.filter((e): e is Record<string, unknown> => Boolean(e && typeof e === 'object'))
    : [];

  const resolvedLabels: Record<string, string> = {};
  const values = buildInitialValues({
    recordId,
    recordType,
    auth,
    components,
    relationship,
    resolvedLabels,
  });

  // Resolve CI display names for prefilled reference/referencetree fields.
  const idsByType = new Map<string, Array<{ fieldName: string; id: string }>>();
  for (const c of components) {
    if (c.editor !== 'reference' && c.editor !== 'referencetree') continue;
    if (resolvedLabels[c.name]) continue;
    const rawVal = values[c.name];
    if (typeof rawVal !== 'string' || !rawVal.trim()) continue;
    const ciTypeId = String(c.raw.reference ?? c.referenceType ?? '').trim();
    if (!ciTypeId) continue;
    const bucket = idsByType.get(ciTypeId) ?? [];
    bucket.push({ fieldName: c.name, id: rawVal.trim() });
    idsByType.set(ciTypeId, bucket);
  }
  await Promise.all(
    Array.from(idsByType.entries()).map(async ([ciTypeId, refs]) => {
      try {
        const names = await ehallFetchCiDisplayNames(
          session,
          ciTypeId,
          refs.map((r) => r.id),
          client,
        );
        for (const ref of refs) {
          const label = names[ref.id];
          if (label) resolvedLabels[ref.fieldName] = label;
        }
      } catch {
        // Non-fatal
      }
    }),
  );

  // Preload lookup options for lookup/radiogroup/checkbox fields.
  const lookups: Record<string, Record<string, unknown>[]> = {};
  const refTypes = new Set(
    components
      .filter((c) => ['lookup', 'radiogroup', 'checkbox'].includes(c.editor) && c.referenceType)
      .map((c) => c.referenceType),
  );
  await Promise.all(
    Array.from(refTypes).map(async (refType) => {
      try {
        lookups[refType] = await ehallFetchLookupOptions(session, refType, 50, client);
      } catch {
        // Non-fatal
      }
    }),
  );

  // Execute `init` rule if declared by `getTriggerList`.
  let initPatch: Record<string, unknown> | null = null;
  if (formId && triggers.some((t) => String(t.type ?? '') === 'init')) {
    try {
      initPatch = await ehallExecuteFormRule(
        session,
        {
          formId,
          triggerType: 'init',
          triggerParam: true,
          data: values,
        },
        client,
      );
      const patchValues = initPatch.values;
      if (patchValues && typeof patchValues === 'object' && !Array.isArray(patchValues)) {
        Object.assign(values, patchValues);
      }
    } catch {
      // Non-fatal
    }
  }

  return {
    serviceCatalogId,
    hasPermission: hasPowerRaw === true,
    formId,
    nodeId,
    recordId,
    recordType,
    submitActionId,
    actions,
    components,
    triggers,
    values,
    authUser: auth,
    lookups,
    relationship,
    resolvedLabels,
    ...(initPatch ? { initPatch } : {}),
  };
}

export async function ehallCallRpc(
  session: SessionContext,
  method: string,
  params?: unknown[] | null,
): Promise<{ result: unknown }> {
  const result = await createEhallClient(session).rpc(method, params ?? null);
  return { result };
}
