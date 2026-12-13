import { Hono } from 'hono';
import type { Env } from '../../env';
import { BadRequestError, okJson } from '../../core/errors';
import { requireSession } from '../../core/middleware';
import {
  fetchCampusCardInfo,
  fetchCampusCardPaymentCode,
  fetchCampusCardRecords,
  fetchDormitoryInfo,
  fetchElectricityAreas,
  fetchElectricityBalance,
  fetchElectricityBuildings,
  fetchElectricityFloors,
  fetchElectricityRooms,
  preorderElectricity,
} from './gateway';
import { fetchHotWaterRecords, startHotWater, stopHotWater } from './hot-water';

export const campusRoutes = new Hono<{ Bindings: Env }>();
campusRoutes.use('*', requireSession);

campusRoutes.get('/card', async (c) => {
  const forceRefresh = c.req.query('forceRefresh') === 'true';
  return okJson(c, await fetchCampusCardInfo(c.get('session'), forceRefresh));
});

campusRoutes.get('/card/payment-code', async (c) => {
  const forceRefresh = c.req.query('forceRefresh') === 'true';
  return okJson(c, await fetchCampusCardPaymentCode(c.get('session'), forceRefresh));
});

campusRoutes.get('/card/records', async (c) => {
  const beginDate = c.req.query('beginDate')?.trim();
  const endDate = c.req.query('endDate')?.trim();
  if (!beginDate || !endDate) {
    throw new BadRequestError('缺少 beginDate 或 endDate 参数', 'bad_request');
  }
  return okJson(
    c,
    await fetchCampusCardRecords(c.get('session'), {
      beginDate,
      endDate,
      tradeType: c.req.query('tradeType'),
    }),
  );
});

campusRoutes.get('/dormitory', async (c) => {
  return okJson(c, await fetchDormitoryInfo(c.get('session')));
});

export const electricityRoutes = new Hono<{ Bindings: Env }>();
electricityRoutes.use('*', requireSession);

electricityRoutes.get('/', async (c) => {
  const areaName = c.req.query('areaName')?.trim();
  const buildingName = c.req.query('buildingName')?.trim();
  const roomId = c.req.query('roomId')?.trim();
  const mertype = c.req.query('mertype')?.trim();
  if (!areaName || !buildingName || !roomId || !mertype) {
    return okJson(c, null);
  }
  return okJson(
    c,
    await fetchElectricityBalance(c.get('session'), { areaName, buildingName, roomId, mertype }),
  );
});

electricityRoutes.get('/areas', async (c) => okJson(c, await fetchElectricityAreas(c.get('session'))));

electricityRoutes.get('/buildings', async (c) => {
  const areaName = c.req.query('areaName')?.trim();
  if (!areaName) throw new BadRequestError('缺少 areaName 参数', 'bad_request');
  return okJson(c, await fetchElectricityBuildings(c.get('session'), areaName));
});

electricityRoutes.get('/floors', async (c) => {
  const areaName = c.req.query('areaName')?.trim() ?? '';
  const buildingName = c.req.query('buildingName')?.trim() ?? '';
  return okJson(c, await fetchElectricityFloors(c.get('session'), areaName, buildingName));
});

electricityRoutes.get('/rooms', async (c) => {
  const areaName = c.req.query('areaName')?.trim();
  const buildingName = c.req.query('buildingName')?.trim();
  if (!areaName || !buildingName) {
    throw new BadRequestError('缺少 areaName 或 buildingName 参数', 'bad_request');
  }
  return okJson(c, await fetchElectricityRooms(c.get('session'), areaName, buildingName));
});

electricityRoutes.get('/balance', async (c) => {
  const areaName = c.req.query('areaName')?.trim();
  const buildingName = c.req.query('buildingName')?.trim();
  const roomId = c.req.query('roomId')?.trim();
  const mertype = c.req.query('mertype')?.trim();
  if (!areaName || !buildingName || !roomId || !mertype) {
    throw new BadRequestError('缺少 areaName/buildingName/roomId/mertype 参数', 'bad_request');
  }
  return okJson(
    c,
    await fetchElectricityBalance(c.get('session'), { areaName, buildingName, roomId, mertype }),
  );
});

electricityRoutes.post('/preorder', async (c) => {
  const body = await c.req.json<{
    areaName?: string;
    buildingName?: string;
    roomId?: string;
    roomName?: string;
    mertype?: string;
    amount?: number;
  }>();
  if (!body.areaName || !body.buildingName || !body.roomId || !body.mertype || !body.amount) {
    throw new BadRequestError('缺少电费充值必填参数', 'bad_request');
  }
  return okJson(
    c,
    await preorderElectricity(c.get('session'), {
      areaName: body.areaName,
      buildingName: body.buildingName,
      roomId: body.roomId,
      roomName: body.roomName,
      mertype: body.mertype,
      amount: Number(body.amount),
    }),
  );
});

export const hotWaterRoutes = new Hono<{ Bindings: Env }>();
hotWaterRoutes.use('*', requireSession);

hotWaterRoutes.post('/start', async (c) => {
  const body = await c.req.json<{ poscode?: string }>();
  const poscode = body.poscode?.trim();
  if (!poscode) throw new BadRequestError('缺少 poscode 参数', 'bad_request');
  return okJson(c, await startHotWater(c.get('session'), poscode));
});

hotWaterRoutes.post('/stop', async (c) => {
  const body = await c.req.json<{ poscode?: string }>();
  const poscode = body.poscode?.trim();
  if (!poscode) throw new BadRequestError('缺少 poscode 参数', 'bad_request');
  return okJson(c, await stopHotWater(c.get('session'), poscode));
});

hotWaterRoutes.get('/records', async (c) => okJson(c, await fetchHotWaterRecords(c.get('session'))));
