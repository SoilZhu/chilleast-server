import { CampusEndpoints } from '../../core/endpoints';
import { CampusError, NetworkFailureError } from '../../core/errors';
import type { SessionContext } from '../../core/session';
import {
  extractSubmitEncFromHtml,
  generateSeatEnc,
  parseBookDetailHtml,
  parseBookSearchHtml,
  parseLevelNames,
  parseLibraryResponseMap,
  parseUsedSeats,
} from './parser';

const OFFICE_BASE = 'https://office.chaoxing.com';
const DEPT_ID_ENC = '4dc85b11270eab26';
const OPAC_BASE = 'https://superlib.hunau.edu.cn';
const MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Mobile Safari/537.36';

async function ensureSeatSession(session: SessionContext, force = false): Promise<void> {
  if (!force && session.cookieJar.getCookieValue('JSESSIONID', 'office.chaoxing.com')) return;
  await session.http
    .get(`${OFFICE_BASE}/front/third/apps/seat/index?fidEnc=${DEPT_ID_ENC}`, {
      headers: { 'User-Agent': MOBILE_UA },
    })
    .catch(() => {});
}

async function officeGetJson(
  session: SessionContext,
  url: string,
  defaultError: string,
  isRetry = false,
): Promise<Record<string, unknown>> {
  await ensureSeatSession(session, isRetry);
  const res = await session.http.get(url, {
    headers: {
      'User-Agent': MOBILE_UA,
      Referer: `${OFFICE_BASE}/front/third/apps/seat/index?fidEnc=${DEPT_ID_ENC}`,
      'X-Requested-With': 'XMLHttpRequest',
    },
  });
  if (res.statusCode !== 200) {
    throw new NetworkFailureError(`${defaultError}: HTTP ${res.statusCode}`);
  }
  try {
    return parseLibraryResponseMap(res.body, defaultError);
  } catch (err) {
    if (!isRetry && err instanceof CampusError && err.code === 'library_error') {
      return officeGetJson(session, url, defaultError, true);
    }
    throw err;
  }
}

export async function fetchLibrarySeatsIndex(session: SessionContext): Promise<unknown> {
  const map = await officeGetJson(
    session,
    `${OFFICE_BASE}/data/apps/seat/index?fidEnc=${DEPT_ID_ENC}&r=${Date.now()}`,
    '获取图书馆座位主页失败',
  );
  return map.data ?? map;
}

export async function fetchLibraryReserveHistory(
  session: SessionContext,
  params: { indexId?: number; pageSize?: number; type?: number },
): Promise<{ reserveList: unknown[]; exitNextPage: boolean }> {
  const u = new URL(`${OFFICE_BASE}/data/apps/seat/reservelist`);
  u.searchParams.set('indexId', String(params.indexId ?? 0));
  u.searchParams.set('pageSize', String(params.pageSize ?? 20));
  u.searchParams.set('type', String(params.type ?? -1));
  u.searchParams.set('fidEnc', DEPT_ID_ENC);
  u.searchParams.set('showQrCode', '0');

  const map = await officeGetJson(session, u.toString(), '获取图书馆预约记录失败');
  const data = (map.data ?? {}) as Record<string, unknown>;
  return {
    reserveList: Array.isArray(data.reserveList) ? data.reserveList : [],
    exitNextPage: data.exitNextPage === true,
  };
}

export async function fetchLibraryRooms(session: SessionContext, day: string): Promise<unknown> {
  const map = await officeGetJson(
    session,
    `${OFFICE_BASE}/data/apps/seat/room/list?time=&cpage=1&pageSize=100&firstLevelName=&secondLevelName=&thirdLevelName=&day=${encodeURIComponent(day)}&deptIdEnc=${DEPT_ID_ENC}`,
    '获取阅览室列表失败',
  );
  const data = (map.data ?? {}) as Record<string, unknown>;
  return data.seatRoomList ?? data;
}

export async function checkLibraryReserveWindow(
  session: SessionContext,
  roomId: number,
  day: string,
): Promise<unknown> {
  await ensureSeatSession(session);
  const u = new URL(`${OFFICE_BASE}/data/apps/seat/room/reserve-window/check`);
  u.searchParams.set('roomId', String(roomId));
  u.searchParams.set('day', day);
  u.searchParams.set('deptIdEnc', DEPT_ID_ENC);
  u.searchParams.set('fidEnc', DEPT_ID_ENC);
  const res = await session.http.get(u.toString(), {
    headers: {
      'User-Agent': MOBILE_UA,
      Referer: `${OFFICE_BASE}/front/third/apps/seat/list?deptIdEnc=${DEPT_ID_ENC}`,
      'X-Requested-With': 'XMLHttpRequest',
    },
  });
  if (res.statusCode !== 200) {
    throw new NetworkFailureError(`检查预约窗口失败: HTTP ${res.statusCode}`);
  }
  const map = parseLibraryResponseMap(res.body, '检查预约窗口失败');
  return map.data ?? {};
}

export async function fetchLibrarySeatGrid(session: SessionContext, roomId: number): Promise<unknown> {
  const map = await officeGetJson(
    session,
    `${OFFICE_BASE}/data/apps/seat/seatgrid/roomid?roomId=${roomId}&fidEnc=${DEPT_ID_ENC}`,
    '获取座位分布图失败',
  );
  return map.data ?? map;
}

export async function fetchLibraryUsedSeats(
  session: SessionContext,
  params: { roomId: number; day: string; startTime: string; endTime: string },
): Promise<{ usedSeats: string[] }> {
  const url = `${OFFICE_BASE}/data/apps/seat/getusedtimes?roomId=${params.roomId}&day=${encodeURIComponent(params.day)}&startTime=${encodeURIComponent(params.startTime)}&endTime=${encodeURIComponent(params.endTime)}`;
  const map = await officeGetJson(session, url, '获取已占用座位失败');
  const data = (map.data ?? {}) as Record<string, unknown>;
  return { usedSeats: parseUsedSeats(data) };
}

export async function fetchLibraryLevels(
  session: SessionContext,
  params: { type: number; firstLevelName?: string; secondLevelName?: string },
): Promise<string[]> {
  await ensureSeatSession(session);
  const form: Record<string, string> = {
    deptIdEnc: DEPT_ID_ENC,
    type: String(params.type),
  };
  if (params.firstLevelName) form.firstLevelName = params.firstLevelName;
  if (params.secondLevelName) form.secondLevelName = params.secondLevelName;
  const res = await session.http.postForm(`${OFFICE_BASE}/data/apps/seat/levels`, form, {
    headers: {
      'User-Agent': MOBILE_UA,
      Origin: OFFICE_BASE,
      Referer: `${OFFICE_BASE}/front/third/apps/seat/live/select?deptIdEnc=${DEPT_ID_ENC}`,
      'X-Requested-With': 'XMLHttpRequest',
    },
  });
  if (res.statusCode !== 200) {
    throw new NetworkFailureError(`获取楼层分类失败: HTTP ${res.statusCode}`);
  }
  const map = parseLibraryResponseMap(res.body, '获取楼层分类失败');
  return parseLevelNames((map.data ?? {}) as Record<string, unknown>, params.type);
}

export async function fetchLibraryStartEndTime(session: SessionContext): Promise<unknown> {
  await ensureSeatSession(session);
  const res = await session.http.postForm(
    `${OFFICE_BASE}/data/apps/seat/getstartendtime`,
    { deptIdEnc: DEPT_ID_ENC },
    {
      headers: {
        'User-Agent': MOBILE_UA,
        Origin: OFFICE_BASE,
        Referer: `${OFFICE_BASE}/front/third/apps/seat/live/select?deptIdEnc=${DEPT_ID_ENC}`,
        'X-Requested-With': 'XMLHttpRequest',
      },
    },
  );
  if (res.statusCode !== 200) {
    throw new NetworkFailureError(`获取开放时间失败: HTTP ${res.statusCode}`);
  }
  const map = parseLibraryResponseMap(res.body, '获取开放时间失败');
  return map.data ?? map;
}

async function fetchSubmitEnc(session: SessionContext, pageUrl: string): Promise<string> {
  const res = await session.http.get(pageUrl, { headers: { 'User-Agent': MOBILE_UA } });
  const enc = extractSubmitEncFromHtml(res.body);
  if (!enc) throw new CampusError('无法获取预约签名凭证 submit_enc', 502, 'upstream_changed');
  return enc;
}

export async function reserveLibrarySeat(
  session: SessionContext,
  body: { roomId: number; seatNum: string; day: string; startTime: string; endTime: string },
): Promise<unknown> {
  await ensureSeatSession(session);
  const selectUrl = `${OFFICE_BASE}/front/third/apps/seat/select?deptIdEnc=${DEPT_ID_ENC}&id=${body.roomId}&day=${encodeURIComponent(body.day)}&backLevel=2&fidEnc=${DEPT_ID_ENC}`;
  const submitEnc = await fetchSubmitEnc(session, selectUrl);
  const params: Record<string, unknown> = {
    deptIdEnc: DEPT_ID_ENC,
    roomId: body.roomId,
    day: body.day,
    startTime: body.startTime,
    endTime: body.endTime,
    seatNum: body.seatNum,
    captcha: '',
    wyToken: '',
  };
  const enc = generateSeatEnc(params, submitEnc);
  const form: Record<string, string> = {
    deptIdEnc: DEPT_ID_ENC,
    roomId: String(body.roomId),
    day: body.day,
    startTime: body.startTime,
    endTime: body.endTime,
    seatNum: body.seatNum,
    captcha: '',
    wyToken: '',
    enc,
  };
  const res = await session.http.postForm(`${OFFICE_BASE}/data/apps/seat/submit`, form, {
    headers: {
      'User-Agent': MOBILE_UA,
      Referer: selectUrl,
      'X-Requested-With': 'XMLHttpRequest',
    },
  });
  const map = parseLibraryResponseMap(res.body, '预约座位失败');
  const data = (map.data ?? {}) as Record<string, unknown>;
  return data.seatReserve ?? data;
}

export async function matchLibrarySeat(
  session: SessionContext,
  body: {
    startTime: string;
    endTime: string;
    firstLevelName?: string;
    secondLevelName?: string;
    thirdLevelName?: string;
  },
): Promise<unknown> {
  await ensureSeatSession(session);
  const res = await session.http.postForm(
    `${OFFICE_BASE}/data/apps/seat/getseatinfo`,
    {
      deptIdEnc: DEPT_ID_ENC,
      startTime: body.startTime,
      endTime: body.endTime,
      firstLevelName: body.firstLevelName ?? '',
      secondLevelName: body.secondLevelName ?? '',
      thirdLevelName: body.thirdLevelName ?? '',
    },
    {
      headers: {
        'User-Agent': MOBILE_UA,
        Origin: OFFICE_BASE,
        Referer: `${OFFICE_BASE}/front/third/apps/seat/live/select?deptIdEnc=${DEPT_ID_ENC}`,
        'X-Requested-With': 'XMLHttpRequest',
      },
    },
  );
  if (res.statusCode !== 200) {
    throw new NetworkFailureError(`快速匹配座位失败: HTTP ${res.statusCode}`);
  }
  const map = parseLibraryResponseMap(res.body, '暂无符合条件的空闲座位');
  const data = (map.data ?? {}) as Record<string, unknown>;
  return data.matchReserve ?? data;
}

export async function signInLibrarySeat(session: SessionContext, body: Record<string, unknown>): Promise<{ success: boolean }> {
  await ensureSeatSession(session);
  const id = String(body.id ?? body.reserveId ?? '');
  const u = new URL(`${OFFICE_BASE}/data/apps/seat/sign`);
  u.searchParams.set('id', id);
  const res = await session.http.get(u.toString(), {
    headers: {
      'User-Agent': MOBILE_UA,
      Accept: 'application/json, text/javascript, */*; q=0.01',
      Origin: OFFICE_BASE,
      Referer: `${OFFICE_BASE}/front/third/apps/seat/index?fidEnc=${DEPT_ID_ENC}`,
      'X-Requested-With': 'XMLHttpRequest',
    },
  });
  parseLibraryResponseMap(res.body, '签到失败');
  return { success: true };
}

export async function signBackLibrarySeat(session: SessionContext, body: Record<string, unknown>): Promise<{ success: boolean }> {
  await ensureSeatSession(session);
  const id = String(body.id ?? body.reserveId ?? '');
  const u = new URL(`${OFFICE_BASE}/data/apps/seat/signback`);
  u.searchParams.set('id', id);
  if (body.objectId) u.searchParams.set('objectId', String(body.objectId));
  const res = await session.http.get(u.toString(), {
    headers: {
      'User-Agent': MOBILE_UA,
      Accept: 'application/json, text/javascript, */*; q=0.01',
      Origin: OFFICE_BASE,
      Referer: `${OFFICE_BASE}/front/third/apps/seat/index?fidEnc=${DEPT_ID_ENC}`,
      'X-Requested-With': 'XMLHttpRequest',
    },
  });
  parseLibraryResponseMap(res.body, '退座失败');
  return { success: true };
}

export async function cancelLibrarySeat(session: SessionContext, reserveId: number): Promise<{ success: boolean }> {
  await ensureSeatSession(session);
  const res = await session.http.get(`${OFFICE_BASE}/data/apps/seat/cancel?id=${reserveId}`, {
    headers: {
      'User-Agent': MOBILE_UA,
      Referer: `${OFFICE_BASE}/front/third/apps/seat/index?fidEnc=${DEPT_ID_ENC}`,
      'X-Requested-With': 'XMLHttpRequest',
    },
  });
  parseLibraryResponseMap(res.body, '取消预约失败');
  return { success: true };
}

export async function searchLibraryBooks(
  session: SessionContext,
  keyword: string,
  searchType = 'title',
): Promise<ReturnType<typeof parseBookSearchHtml>> {
  const u = new URL(`${OPAC_BASE}/search/searchList`);
  u.searchParams.set('kw', keyword.trim());
  u.searchParams.set('xc', '3');
  u.searchParams.set('schoolid', '193');
  u.searchParams.set('searchtype', searchType);
  const res = await session.http.get(u.toString(), {
    headers: {
      'User-Agent': CampusEndpoints.chaoxingUserAgent,
      Referer: `${OPAC_BASE}/`,
    },
  });
  if (res.statusCode !== 200) {
    throw new NetworkFailureError(`OPAC 检索失败: HTTP ${res.statusCode}`);
  }
  return parseBookSearchHtml(res.body);
}

export async function fetchLibraryBookDetail(
  session: SessionContext,
  detailParam: string,
): Promise<ReturnType<typeof parseBookDetailHtml>> {
  const res = await session.http.postForm(
    `${OPAC_BASE}/search/bookDetail`,
    {
      detailParam,
      language: '',
      xc: '3',
      schoolid: '193',
    },
    {
      headers: {
        'User-Agent': CampusEndpoints.chaoxingUserAgent,
        Referer: `${OPAC_BASE}/`,
      },
    },
  );
  if (res.statusCode !== 200) {
    throw new NetworkFailureError(`OPAC 详情获取失败: HTTP ${res.statusCode}`);
  }
  return parseBookDetailHtml(res.body);
}
