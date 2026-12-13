import { Hono } from 'hono';
import type { Env } from '../../env';
import { BadRequestError, okJson } from '../../core/errors';
import { requireSession } from '../../core/middleware';
import {
  cancelLibrarySeat,
  checkLibraryReserveWindow,
  fetchLibraryBookDetail,
  fetchLibraryLevels,
  fetchLibraryReserveHistory,
  fetchLibraryRooms,
  fetchLibrarySeatGrid,
  fetchLibrarySeatsIndex,
  fetchLibraryStartEndTime,
  fetchLibraryUsedSeats,
  matchLibrarySeat,
  reserveLibrarySeat,
  searchLibraryBooks,
  signBackLibrarySeat,
  signInLibrarySeat,
} from './gateway';

export const libraryRoutes = new Hono<{ Bindings: Env }>();
libraryRoutes.use('*', requireSession);

libraryRoutes.get('/seats', async (c) => okJson(c, await fetchLibrarySeatsIndex(c.get('session'))));

libraryRoutes.get('/rooms', async (c) => {
  const day = c.req.query('day')?.trim();
  if (!day) throw new BadRequestError('缺少 day 参数', 'bad_request');
  return okJson(c, await fetchLibraryRooms(c.get('session'), day));
});

libraryRoutes.get('/seats/reserve-window/check', async (c) => {
  const roomId = Number.parseInt(c.req.query('roomId') ?? '', 10);
  const day = c.req.query('day')?.trim();
  if (Number.isNaN(roomId) || !day) {
    throw new BadRequestError('缺少或无效的 roomId 或 day 参数', 'bad_request');
  }
  return okJson(c, await checkLibraryReserveWindow(c.get('session'), roomId, day));
});

libraryRoutes.get('/seats/grid', async (c) => {
  const roomId = Number.parseInt(c.req.query('roomId') ?? '', 10);
  if (Number.isNaN(roomId)) throw new BadRequestError('缺少或无效的 roomId 参数', 'bad_request');
  return okJson(c, await fetchLibrarySeatGrid(c.get('session'), roomId));
});

libraryRoutes.get('/seats/used', async (c) => {
  const roomId = Number.parseInt(c.req.query('roomId') ?? '', 10);
  const day = c.req.query('day')?.trim();
  const startTime = c.req.query('startTime')?.trim();
  const endTime = c.req.query('endTime')?.trim();
  if (Number.isNaN(roomId) || !day || !startTime || !endTime) {
    throw new BadRequestError('缺少 roomId/day/startTime/endTime 参数', 'bad_request');
  }
  return okJson(c, await fetchLibraryUsedSeats(c.get('session'), { roomId, day, startTime, endTime }));
});

libraryRoutes.get('/levels', async (c) => {
  const roomIdParam = c.req.query('roomId');
  const dayParam = c.req.query('day')?.trim();
  if (roomIdParam && dayParam) {
    const roomId = Number.parseInt(roomIdParam, 10);
    if (Number.isNaN(roomId)) throw new BadRequestError('无效的 roomId 参数', 'bad_request');
    return okJson(c, await checkLibraryReserveWindow(c.get('session'), roomId, dayParam));
  }
  const type = Number.parseInt(c.req.query('type') ?? '0', 10);
  return okJson(
    c,
    await fetchLibraryLevels(c.get('session'), {
      type: Number.isNaN(type) ? 0 : type,
      firstLevelName: c.req.query('firstLevelName'),
      secondLevelName: c.req.query('secondLevelName'),
    }),
  );
});

libraryRoutes.get('/seats/start-end-time', async (c) =>
  okJson(c, await fetchLibraryStartEndTime(c.get('session'))),
);

libraryRoutes.post('/seats/reserve', async (c) => {
  const body = await c.req.json<{
    roomId?: number;
    seatNum?: string;
    day?: string;
    startTime?: string;
    endTime?: string;
  }>();
  if (!body.roomId || !body.seatNum || !body.day || !body.startTime || !body.endTime) {
    throw new BadRequestError('缺少预约必填参数', 'bad_request');
  }
  return okJson(
    c,
    await reserveLibrarySeat(c.get('session'), {
      roomId: body.roomId,
      seatNum: body.seatNum,
      day: body.day,
      startTime: body.startTime,
      endTime: body.endTime,
    }),
  );
});

libraryRoutes.post('/seats/match', async (c) => {
  const body = await c.req.json<{
    startTime?: string;
    endTime?: string;
    firstLevelName?: string;
    secondLevelName?: string;
    thirdLevelName?: string;
  }>();
  if (!body.startTime || !body.endTime) {
    throw new BadRequestError('缺少 startTime/endTime 参数', 'bad_request');
  }
  return okJson(
    c,
    await matchLibrarySeat(c.get('session'), {
      startTime: body.startTime,
      endTime: body.endTime,
      firstLevelName: body.firstLevelName,
      secondLevelName: body.secondLevelName,
      thirdLevelName: body.thirdLevelName,
    }),
  );
});

libraryRoutes.post('/seats/sign', async (c) => {
  const body = await c.req.json<Record<string, unknown>>();
  return okJson(c, await signInLibrarySeat(c.get('session'), body));
});

libraryRoutes.post('/seats/sign-back', async (c) => {
  const body = await c.req.json<Record<string, unknown>>();
  return okJson(c, await signBackLibrarySeat(c.get('session'), body));
});

libraryRoutes.post('/seats/cancel', async (c) => {
  const body = await c.req.json<{ reserveId?: number }>();
  if (!body.reserveId) throw new BadRequestError('缺少 reserveId 参数', 'bad_request');
  return okJson(c, await cancelLibrarySeat(c.get('session'), body.reserveId));
});

libraryRoutes.get('/reserve-history', async (c) => {
  const rawIndexId = c.req.query('indexId');
  const rawPageSize = c.req.query('pageSize');
  const rawType = c.req.query('type');
  const indexId = rawIndexId != null ? Number.parseInt(rawIndexId, 10) : 0;
  const pageSize = rawPageSize != null ? Number.parseInt(rawPageSize, 10) : 20;
  const type = rawType != null ? Number.parseInt(rawType, 10) : -1;
  return okJson(
    c,
    await fetchLibraryReserveHistory(c.get('session'), {
      indexId: Number.isNaN(indexId) ? 0 : indexId,
      pageSize: Number.isNaN(pageSize) ? 20 : pageSize,
      type: Number.isNaN(type) ? -1 : type,
    }),
  );
});

libraryRoutes.get('/books', async (c) => {
  const keyword = c.req.query('keyword')?.trim();
  if (!keyword) throw new BadRequestError('缺少 keyword 参数', 'bad_request');
  const searchType = c.req.query('searchType')?.trim() || 'title';
  return okJson(c, await searchLibraryBooks(c.get('session'), keyword, searchType));
});

libraryRoutes.get('/books/detail', async (c) => {
  const detailParam = c.req.query('detailParam')?.trim();
  if (!detailParam) throw new BadRequestError('缺少 detailParam 参数', 'bad_request');
  return okJson(c, await fetchLibraryBookDetail(c.get('session'), detailParam));
});
