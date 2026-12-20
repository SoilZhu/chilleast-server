import { Hono } from 'hono';
import type { Env } from '../../env';
import { BadRequestError, okJson } from '../../core/errors';
import { requireSession } from '../../core/middleware';
import {
  fetchSunshineCompletedLetters,
  fetchSunshineDepartments,
  fetchSunshineDetail,
  fetchSunshineLetters,
  fetchSunshineMyTickets,
  fetchSunshineStatistics,
  submitSunshineAppeal,
} from './sunshine';
import {
  callRepairRpc,
  cancelRepairOrder,
  deleteRepairAttachment,
  fetchRepairCatalogs,
  fetchRepairDetail,
  fetchRepairImage,
  fetchRepairLookups,
  fetchRepairOrders,
  fetchRepairReferences,
  submitRepairOrder,
  uploadRepairAttachment,
} from './repair';

export const sunshineRoutes = new Hono<{ Bindings: Env }>();
sunshineRoutes.use('*', requireSession);

sunshineRoutes.get('/departments', async (c) => okJson(c, await fetchSunshineDepartments(c.get('session'))));
sunshineRoutes.get('/statistics', async (c) => okJson(c, await fetchSunshineStatistics(c.get('session'))));
sunshineRoutes.get('/letters', async (c) => okJson(c, await fetchSunshineLetters(c.get('session'))));
sunshineRoutes.get('/completed-letters', async (c) => {
  const rawPageIndex = c.req.query('pageIndex');
  const rawPageSize = c.req.query('pageSize');
  const pageIndex = rawPageIndex != null ? Number.parseInt(rawPageIndex, 10) : 1;
  const pageSize = rawPageSize != null ? Number.parseInt(rawPageSize, 10) : 20;
  return okJson(
    c,
    await fetchSunshineCompletedLetters(c.get('session'), { pageIndex, pageSize }),
  );
});
sunshineRoutes.get('/my-tickets', async (c) => okJson(c, await fetchSunshineMyTickets(c.get('session'))));
sunshineRoutes.get('/detail', async (c) => {
  const id = c.req.query('id')?.trim();
  if (!id) throw new BadRequestError('缺少 id 参数', 'bad_request');
  return okJson(c, await fetchSunshineDetail(c.get('session'), id));
});
sunshineRoutes.post('/submit', async (c) => {
  const body = await c.req.json<Record<string, string>>();
  const res = await submitSunshineAppeal(c.get('session'), body);
  return okJson(c, res.result);
});

export const repairRoutes = new Hono<{ Bindings: Env }>();
repairRoutes.use('*', requireSession);

repairRoutes.get('/catalogs', async (c) => okJson(c, await fetchRepairCatalogs(c.get('session'))));
repairRoutes.get('/references', async (c) => {
  const type = c.req.query('type')?.trim();
  if (!type) throw new BadRequestError('缺少 type 参数', 'bad_request');
  const query = c.req.query('query') ?? '';
  return okJson(c, await fetchRepairReferences(c.get('session'), type, query));
});
repairRoutes.get('/lookups', async (c) => {
  const type = c.req.query('type')?.trim();
  if (!type) throw new BadRequestError('缺少 type 参数', 'bad_request');
  const parentId = c.req.query('parentId')?.trim() || undefined;
  return okJson(c, await fetchRepairLookups(c.get('session'), type, parentId));
});
repairRoutes.get('/orders', async (c) => {
  const ongoing = c.req.query('ongoing') !== 'false';
  const isDraft = c.req.query('isDraft') === 'true';
  const pageIndex = Number.parseInt(c.req.query('pageIndex') ?? '1', 10) || 1;
  const pageSize = Number.parseInt(c.req.query('pageSize') ?? '10', 10) || 10;
  return okJson(
    c,
    await fetchRepairOrders(c.get('session'), { ongoing, isDraft, pageIndex, pageSize }),
  );
});
repairRoutes.get('/orders/detail', async (c) => {
  const id = c.req.query('id')?.trim();
  if (!id) throw new BadRequestError('缺少 id 参数', 'bad_request');
  return okJson(c, await fetchRepairDetail(c.get('session'), id));
});
repairRoutes.post('/submit', async (c) => {
  const body = await c.req.json<Record<string, unknown>>();
  return okJson(c, await submitRepairOrder(c.get('session'), body));
});
repairRoutes.post('/cancel', async (c) => {
  const body = await c.req.json<Record<string, unknown>>();
  return okJson(c, await cancelRepairOrder(c.get('session'), body));
});
repairRoutes.post('/rpc', async (c) => {
  const body = await c.req.json<{ method?: string; params?: unknown }>();
  const method = body.method?.trim();
  if (!method) throw new BadRequestError('缺少 method 参数', 'bad_request');
  return okJson(c, await callRepairRpc(c.get('session'), method, body.params ?? null));
});
repairRoutes.get('/image', async (c) => {
  const url = c.req.query('url')?.trim();
  if (!url) throw new BadRequestError('缺少 url 参数', 'bad_request');
  const img = await fetchRepairImage(c.get('session'), url);
  if (!img) return c.body(null, 404);
  return new Response(img.bytes, {
    status: 200,
    headers: { 'Content-Type': img.contentType, 'Cache-Control': 'private, max-age=300' },
  });
});
repairRoutes.post('/attachments', async (c) => {
  const body = await c.req.json<{
    instanceId?: string;
    fieldName?: string;
    fileName?: string;
    contentBase64?: string;
    realName?: string;
    uid?: string;
  }>();
  if (!body.instanceId || !body.fieldName || !body.fileName || !body.contentBase64) {
    throw new BadRequestError('缺少 instanceId、fieldName、fileName 或 contentBase64 参数', 'bad_request');
  }
  return okJson(
    c,
    await uploadRepairAttachment(c.get('session'), {
      instanceId: body.instanceId,
      fieldName: body.fieldName,
      fileName: body.fileName,
      contentBase64: body.contentBase64,
      realName: body.realName,
      uid: body.uid,
    }),
  );
});
repairRoutes.post('/attachments/delete', async (c) => {
  const body = await c.req.json<{ fileId?: string }>();
  const fileId = body.fileId?.trim();
  if (!fileId) throw new BadRequestError('缺少 fileId 参数', 'bad_request');
  return okJson(c, await deleteRepairAttachment(c.get('session'), fileId));
});
