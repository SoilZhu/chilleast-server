import { Hono } from 'hono';
import type { Env } from '../../env';
import { base64ToBytes } from '../../core/crypto';
import { BadRequestError, okJson } from '../../core/errors';
import { requireSession } from '../../core/middleware';
import { loadEmailApplyFormState, submitEmailApply } from './email-apply';
import {
  type EhallOrderStatus,
  ehallCallRpc,
  ehallDeleteAttachment,
  ehallEnsureSession,
  ehallExecuteFormRule,
  ehallFetchCiDisplayNames,
  ehallFetchClassifies,
  ehallFetchDepartments,
  ehallFetchFormTableRows,
  ehallFetchFormTableSchema,
  ehallFetchHotServices,
  ehallFetchIndexCount,
  ehallFetchLookupOptions,
  ehallFetchOrderDetail,
  ehallFetchOrders,
  ehallFetchServiceDetail,
  ehallFetchServices,
  ehallFetchTreeChildren,
  ehallFetchUserCandidates,
  ehallHasPermission,
  ehallListUploadedFiles,
  ehallLoadDynamicForm,
  ehallSaveFormTableRows,
  ehallSubmitDynamicForm,
  ehallUploadAttachment,
} from './gateway';

export const ehallRoutes = new Hono<{ Bindings: Env }>();
ehallRoutes.use('*', requireSession);

ehallRoutes.get('/session', async (c) => {
  const forceRefresh = c.req.query('forceRefresh') === 'true';
  return okJson(c, await ehallEnsureSession(c.get('session'), forceRefresh));
});

ehallRoutes.get('/index-count', async (c) => okJson(c, await ehallFetchIndexCount(c.get('session'))));
ehallRoutes.get('/hot-services', async (c) => okJson(c, await ehallFetchHotServices(c.get('session'))));
ehallRoutes.get('/classifies', async (c) => okJson(c, await ehallFetchClassifies(c.get('session'))));
ehallRoutes.get('/departments', async (c) => okJson(c, await ehallFetchDepartments(c.get('session'))));

ehallRoutes.get('/services', async (c) => {
  const classifyId = c.req.query('classifyId')?.trim() || undefined;
  const departmentId = c.req.query('departmentId')?.trim() || undefined;
  return okJson(c, await ehallFetchServices(c.get('session'), { classifyId, departmentId }));
});

ehallRoutes.get('/services/:id', async (c) => {
  const id = c.req.param('id')?.trim();
  if (!id) throw new BadRequestError('缺少服务 id', 'bad_request');
  return okJson(c, await ehallFetchServiceDetail(c.get('session'), id));
});

ehallRoutes.get('/services/:id/permission', async (c) => {
  const id = c.req.param('id')?.trim();
  if (!id) throw new BadRequestError('缺少服务 id', 'bad_request');
  const hasPermission = await ehallHasPermission(c.get('session'), id);
  return okJson(c, { hasPermission });
});

ehallRoutes.get('/services/:id/form', async (c) => {
  const id = c.req.param('id')?.trim();
  if (!id) throw new BadRequestError('缺少服务 id', 'bad_request');
  return okJson(c, await ehallLoadDynamicForm(c.get('session'), id));
});

ehallRoutes.post('/forms/rule', async (c) => {
  const body = await c.req.json<{
    formId?: string;
    triggerType?: string;
    triggerParam?: unknown;
    data?: Record<string, unknown>;
  }>();
  if (!body.formId || !body.triggerType) {
    throw new BadRequestError('缺少 formId 或 triggerType 参数', 'bad_request');
  }
  return okJson(
    c,
    await ehallExecuteFormRule(c.get('session'), {
      formId: body.formId,
      triggerType: body.triggerType,
      triggerParam: body.triggerParam ?? true,
      data: body.data ?? {},
    }),
  );
});

ehallRoutes.post('/forms/submit', async (c) => {
  const body = await c.req.json<{
    serviceCatalogId?: string;
    formId?: string;
    nodeId?: string;
    recordId?: string;
    recordType?: string;
    actionId?: string;
    payload?: Record<string, unknown>;
  }>();
  if (!body.serviceCatalogId || !body.formId || !body.recordId || !body.recordType) {
    throw new BadRequestError('缺少必要表单提交参数', 'bad_request');
  }
  return okJson(
    c,
    await ehallSubmitDynamicForm(c.get('session'), {
      serviceCatalogId: body.serviceCatalogId,
      formId: body.formId,
      nodeId: body.nodeId ?? '',
      recordId: body.recordId,
      recordType: body.recordType,
      actionId: body.actionId ?? '',
      payload: body.payload ?? {},
    }),
  );
});

ehallRoutes.get('/lookups', async (c) => {
  const lookupTypeId = c.req.query('lookupTypeId')?.trim();
  if (!lookupTypeId) throw new BadRequestError('缺少 lookupTypeId 参数', 'bad_request');
  const pageSize = Number.parseInt(c.req.query('pageSize') ?? '50', 10) || 50;
  return okJson(c, await ehallFetchLookupOptions(c.get('session'), lookupTypeId, pageSize));
});

ehallRoutes.post('/ci/display-names', async (c) => {
  const body = await c.req.json<{ ciTypeId?: string; ids?: string[] }>();
  if (!body.ciTypeId || !Array.isArray(body.ids)) {
    throw new BadRequestError('缺少 ciTypeId 或 ids 参数', 'bad_request');
  }
  return okJson(c, await ehallFetchCiDisplayNames(c.get('session'), body.ciTypeId, body.ids));
});

ehallRoutes.get('/ci/tree', async (c) => {
  const ciTypeId = c.req.query('ciTypeId')?.trim();
  const parentId = c.req.query('parentId')?.trim();
  if (!ciTypeId || !parentId) {
    throw new BadRequestError('缺少 ciTypeId 或 parentId 参数', 'bad_request');
  }
  return okJson(c, await ehallFetchTreeChildren(c.get('session'), ciTypeId, parentId));
});

ehallRoutes.post('/users/candidates', async (c) => {
  const body = await c.req.json<{
    workOrderData?: Record<string, unknown>;
    userScope?: Record<string, unknown>;
    query?: string;
    pageIndex?: number;
    pageSize?: number;
  }>();
  return okJson(
    c,
    await ehallFetchUserCandidates(c.get('session'), {
      workOrderData: body.workOrderData ?? {},
      userScope: body.userScope ?? {},
      query: body.query,
      pageIndex: body.pageIndex,
      pageSize: body.pageSize,
    }),
  );
});

ehallRoutes.get('/files', async (c) => {
  const instance = c.req.query('instance')?.trim();
  if (!instance) throw new BadRequestError('缺少 instance 参数', 'bad_request');
  return okJson(c, await ehallListUploadedFiles(c.get('session'), instance));
});

ehallRoutes.post('/files/upload', async (c) => {
  const body = await c.req.json<{
    instance?: string;
    filename?: string;
    contentBase64?: string;
    contentType?: string;
  }>();
  if (!body.instance || !body.filename || !body.contentBase64) {
    throw new BadRequestError('缺少 instance、filename 或 contentBase64 参数', 'bad_request');
  }
  return okJson(
    c,
    await ehallUploadAttachment(c.get('session'), {
      instance: body.instance,
      filename: body.filename,
      bytes: base64ToBytes(body.contentBase64),
      contentType: body.contentType,
    }),
  );
});

ehallRoutes.post('/files/delete', async (c) => {
  const body = await c.req.json<{ fileId?: string }>();
  const fileId = body.fileId?.trim();
  if (!fileId) throw new BadRequestError('缺少 fileId 参数', 'bad_request');
  return okJson(c, { deleted: await ehallDeleteAttachment(c.get('session'), fileId) });
});

ehallRoutes.get('/formtable/schema', async (c) => {
  const childCiTypeId = c.req.query('childCiTypeId')?.trim();
  if (!childCiTypeId) throw new BadRequestError('缺少 childCiTypeId 参数', 'bad_request');
  return okJson(c, await ehallFetchFormTableSchema(c.get('session'), childCiTypeId));
});

ehallRoutes.get('/formtable/rows', async (c) => {
  const recordId = c.req.query('recordId')?.trim();
  const fieldName = c.req.query('fieldName')?.trim();
  const relationTypeId = c.req.query('relationTypeId')?.trim();
  if (!recordId || !fieldName || !relationTypeId) {
    throw new BadRequestError('缺少 recordId、fieldName 或 relationTypeId 参数', 'bad_request');
  }
  return okJson(
    c,
    await ehallFetchFormTableRows(c.get('session'), { recordId, fieldName, relationTypeId }),
  );
});

ehallRoutes.post('/formtable/save', async (c) => {
  const body = await c.req.json<{
    recordType?: string;
    recordId?: string;
    tables?: Record<string, Record<string, unknown>[]>;
  }>();
  if (!body.recordType || !body.recordId || !body.tables) {
    throw new BadRequestError('缺少 recordType、recordId 或 tables 参数', 'bad_request');
  }
  return okJson(
    c,
    await ehallSaveFormTableRows(c.get('session'), {
      recordType: body.recordType,
      recordId: body.recordId,
      tables: body.tables,
    }),
  );
});

ehallRoutes.get('/orders', async (c) => {
  const rawStatus = (c.req.query('status') ?? 'ongoing').trim();
  const status: EhallOrderStatus =
    rawStatus === 'finished' || rawStatus === 'draft' ? rawStatus : 'ongoing';
  const pageIndex = Number.parseInt(c.req.query('pageIndex') ?? '1', 10) || 1;
  const pageSize = Number.parseInt(c.req.query('pageSize') ?? '20', 10) || 20;
  const query = c.req.query('query') ?? '';
  return okJson(
    c,
    await ehallFetchOrders(c.get('session'), { status, pageIndex, pageSize, query }),
  );
});

ehallRoutes.get('/orders/detail', async (c) => {
  const orderId = c.req.query('orderId')?.trim() ?? c.req.query('id')?.trim();
  const orderType = c.req.query('orderType')?.trim() ?? c.req.query('type')?.trim();
  if (!orderId || !orderType) {
    throw new BadRequestError('缺少 orderId 或 orderType 参数', 'bad_request');
  }
  const processInstanceId = c.req.query('processInstanceId')?.trim() ?? '';
  return okJson(
    c,
    await ehallFetchOrderDetail(c.get('session'), { orderId, orderType, processInstanceId }),
  );
});

ehallRoutes.get('/email-apply/form', async (c) => {
  const forceRefresh = c.req.query('forceRefresh') === 'true';
  return okJson(c, await loadEmailApplyFormState(c.get('session'), forceRefresh));
});

ehallRoutes.post('/email-apply/submit', async (c) => {
  const body = await c.req.json<{
    formState?: Record<string, unknown>;
    accountPrefix?: string;
    password?: string;
    purposeName?: string;
  }>();
  if (!body.formState || !body.accountPrefix || !body.password) {
    throw new BadRequestError('缺少 formState、accountPrefix 或 password 参数', 'bad_request');
  }
  return okJson(
    c,
    await submitEmailApply(c.get('session'), {
      formState: body.formState,
      accountPrefix: body.accountPrefix,
      password: body.password,
      purposeName: body.purposeName,
    }),
  );
});

ehallRoutes.post('/rpc', async (c) => {
  const body = await c.req.json<{ method?: string; params?: unknown[] | null }>();
  const method = body.method?.trim();
  if (!method) throw new BadRequestError('缺少 method 参数', 'bad_request');
  return okJson(c, await ehallCallRpc(c.get('session'), method, body.params ?? null));
});
