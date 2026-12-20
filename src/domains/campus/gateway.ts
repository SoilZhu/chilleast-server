import { DkywCrypto } from '../../core/crypto';
import { CampusEndpoints } from '../../core/endpoints';
import { CampusError, NetworkFailureError, SessionExpiredError, UpstreamChangedError } from '../../core/errors';
import type { SessionContext } from '../../core/session';
import {
  deepScanCampusCardInfo,
  extractOpenId,
  isBedHtmlValid,
  isCampusCardErrorHtml,
  parseCampusCardInfoText,
  parseDormitoryHtml,
  parsePaymentCodeHtml,
  type CampusCardInfo,
  type DormitoryInfo,
} from './parser';

const FIN_SERV_BASE = CampusEndpoints.finServBaseUrl;
const FIN_SERV_OAUTH_URL =
  'https://auth.chaoxing.com/connect/oauth2/authorize?appid=5f1cdbd2506748a8a1d7cbe737e40d32&redirect_uri=http%3A%2F%2Ffin-serv.hunau.edu.cn%2Fhomecx%2FopenCXOAuthPage%3Furltype%3D1%26appId%3D5f1cdbd2506748a8a1d7cbe737e40d32%26appKey%3D8VT2Ov83Vv12M8ZC%26uid%3D22073114%26fidEnc%3Da915b52ee0aa18ad%26mappId%3D4556968%26formid%3Dnull&response_type=code&scope=snsapi_base&state=128516';
const DORM_OAUTH_URL =
  'https://auth.chaoxing.com/connect/oauth2/authorize?appid=38dd1e4799a442628765c36f825e9a31&redirect_uri=https%3A%2F%2Fgy.hunau.edu.cn%2Fapp%2Fcontent%2Fmain%2Fsitemap%3FappId%3D38dd1e4799a442628765c36f825e9a31%26appKey%3DYnh108tM4EO5412U%26uid%3D22073114%26fidEnc%3Da915b52ee0aa18ad%26mappId%3D7710759%26formid%3D&response_type=code&scope=snsapi_base&state=128516';
const FACTORY_CODE = 'E013';

export async function ensureFinServOpenId(session: SessionContext, force = false): Promise<string> {
  if (!force && session.state.finServ?.openid) {
    return session.state.finServ.openid;
  }

  let url: string | null = FIN_SERV_OAUTH_URL;
  let referer: string | undefined;
  let finalBody = '';
  let finalUri = new URL(FIN_SERV_OAUTH_URL);

  for (let step = 0; step < 10 && url != null; step++) {
    const res = await session.http.get(url, {
      followRedirects: false,
      upgradeInsecureHosts: [],
      referer,
      headers: {
        'User-Agent': CampusEndpoints.chaoxingUserAgent,
        Accept:
          'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9',
        'Upgrade-Insecure-Requests': '1',
      },
    });
    finalBody = res.body;
    finalUri = res.finalUri;

    const location = res.headers.get('location') ?? '';
    if (res.statusCode >= 300 && res.statusCode < 400 && location) {
      referer = url;
      const next: URL = new URL(location, url);
      const nextUrl = next.toString();
      // Match browser HSTS / fin-serv self-redirect behavior: send http:// once,
      // then upgrade to https:// when the server self-redirects to the same URL.
      if (
        nextUrl === url &&
        next.protocol === 'http:' &&
        next.hostname.endsWith('fin-serv.hunau.edu.cn')
      ) {
        next.protocol = 'https:';
        url = next.toString();
        continue;
      }
      if (nextUrl === url) {
        break;
      }
      url = nextUrl;
      continue;
    }

    const openidFromPage = extractOpenId(res.body, res.finalUri);
    if (openidFromPage) {
      session.state.finServ = { ...session.state.finServ, openid: openidFromPage };
      session.markStateDirty();
      return openidFromPage;
    }
    break;
  }

  const openid = extractOpenId(finalBody, finalUri);
  if (!openid) {
    throw new SessionExpiredError('无法获取校园卡 OpenID，请重新登录');
  }
  session.state.finServ = { ...session.state.finServ, openid };
  session.markStateDirty();
  return openid;
}

async function dkywPost(
  session: SessionContext,
  path: string,
  payload: Record<string, unknown>,
  actionLabel: string,
  isRetry = false,
  options?: {
    includeOpenIdInPayload?: boolean;
    refererPath?: string;
    idempotent?: boolean;
  },
): Promise<Record<string, unknown>> {
  const openid = await ensureFinServOpenId(session, isRetry);
  const fullPayload = options?.includeOpenIdInPayload
    ? { ...payload, openid: payload.openid ?? openid }
    : payload;
  const encrypted = DkywCrypto.encryptPayload(fullPayload);
  const url = `${FIN_SERV_BASE}${path}?openid=${encodeURIComponent(openid)}&connect_redirect=1`;
  const referer = options?.refererPath
    ? `${FIN_SERV_BASE}${options.refererPath.replace('{openid}', encodeURIComponent(openid))}`
    : `${FIN_SERV_BASE}/elepay/openElePay?openid=${encodeURIComponent(openid)}&displayflag=1&id=30`;

  const res = await session.http.postJson(
    url,
    { datajson: encrypted },
    {
      idempotent: options?.idempotent ?? false,
      headers: {
        'User-Agent': CampusEndpoints.chaoxingUserAgent,
        'X-Requested-With': 'XMLHttpRequest',
        Accept: 'application/json, text/javascript, */*; q=0.01',
        Referer: referer,
      },
    },
  );

  if (res.statusCode !== 200) {
    throw new NetworkFailureError(`${actionLabel}失败: HTTP ${res.statusCode}`);
  }

  const decrypted = DkywCrypto.decryptServerResponse(res.body);
  if (!decrypted || typeof decrypted !== 'object' || Array.isArray(decrypted)) {
    if (
      !isRetry &&
      typeof res.body === 'string' &&
      ['openid无效', '页面丢失', '未登录', '会话过期', '资源受限'].some((m) => res.body.includes(m))
    ) {
      return dkywPost(session, path, payload, actionLabel, true, options);
    }
    throw new UpstreamChangedError(`${actionLabel}响应格式异常`);
  }

  const map = decrypted as Record<string, unknown>;
  const msg = String(map.message ?? map.msg ?? '');
  if (
    !isRetry &&
    ['openid无效', '页面丢失', '未登录', '会话过期', '资源受限'].some((m) => msg.includes(m))
  ) {
    return dkywPost(session, path, payload, actionLabel, true, options);
  }
  return map;
}

function extractDkywList(
  data: Record<string, unknown>,
  nestedKeys: string[],
  operation: string,
): unknown[] {
  if (data.success === false) {
    const msg = String(data.message ?? data.msg ?? `${operation} 失败`);
    throw new CampusError(msg, 400, 'fin_serv_error');
  }
  const resultData = data.resultData;
  if (resultData && typeof resultData === 'object' && !Array.isArray(resultData)) {
    const map = resultData as Record<string, unknown>;
    for (const key of nestedKeys) {
      if (Array.isArray(map[key])) return map[key] as unknown[];
    }
    const firstArray = Object.values(map).find((v) => Array.isArray(v));
    if (Array.isArray(firstArray)) return firstArray;
  } else if (Array.isArray(resultData)) {
    return resultData;
  }
  if (Array.isArray(data.data)) {
    return data.data;
  }
  if (data.success === true && (resultData === null || resultData === undefined)) {
    return [];
  }
  throw new UpstreamChangedError(`Unexpected response format for ${operation}`);
}

// ============================================================================
// Campus Card & Transactions
// ============================================================================

async function warmupFinServHomePage(session: SessionContext, openid: string): Promise<void> {
  await session.http
    .get(`${FIN_SERV_BASE}/homeCX/openHomePage?openid=${encodeURIComponent(openid)}&usertype=2`, {
      headers: { 'User-Agent': CampusEndpoints.chaoxingUserAgent },
    })
    .catch(() => {});
}

export async function fetchCampusCardPaymentCode(
  session: SessionContext,
  forceRefresh = false,
): Promise<{
  qrCodeBase64: string;
  paycode: string;
  name?: string;
  idserial?: string;
  balance?: string;
}> {
  const openid = await ensureFinServOpenId(session, forceRefresh);
  await warmupFinServHomePage(session, openid);
  const url = `${FIN_SERV_BASE}/virtualcard/openVirtualcard?openid=${encodeURIComponent(openid)}&displayflag=1&id=27`;
  const referer = `${FIN_SERV_BASE}/homeCX/openHomePage?openid=${encodeURIComponent(openid)}&usertype=2`;
  const res = await session.http.get(url, {
    headers: { 'User-Agent': CampusEndpoints.chaoxingUserAgent, Referer: referer },
  });
  if (isCampusCardErrorHtml(res.body, res.finalUri, 'qrcode')) {
    const freshOpenid = await ensureFinServOpenId(session, true);
    await warmupFinServHomePage(session, freshOpenid);
    const retryUrl = `${FIN_SERV_BASE}/virtualcard/openVirtualcard?openid=${encodeURIComponent(freshOpenid)}&displayflag=1&id=27`;
    const retryReferer = `${FIN_SERV_BASE}/homeCX/openHomePage?openid=${encodeURIComponent(freshOpenid)}&usertype=2`;
    const retryRes = await session.http.get(retryUrl, {
      headers: { 'User-Agent': CampusEndpoints.chaoxingUserAgent, Referer: retryReferer },
    });
    if (isCampusCardErrorHtml(retryRes.body, retryRes.finalUri, 'qrcode')) {
      throw new SessionExpiredError('校园卡会话已过期，请重新登录');
    }
    return buildPaymentCodeResult(session, retryRes.body, freshOpenid);
  }
  return buildPaymentCodeResult(session, res.body, openid);
}

function buildPaymentCodeResult(session: SessionContext, html: string, openid: string) {
  const parsed = parsePaymentCodeHtml(html);
  if (!parsed.qrBase64 || !parsed.paycode) {
    throw new UpstreamChangedError('未能解析校园卡付款码');
  }
  const info =
    (parsed.infoText ? parseCampusCardInfoText(parsed.infoText, openid) : null) ??
    deepScanCampusCardInfo(html, openid);
  if (info?.idserial) {
    session.state.finServ = { ...session.state.finServ, openid, idserial: info.idserial };
    session.markStateDirty();
  }
  return {
    qrCodeBase64: parsed.qrBase64,
    paycode: parsed.paycode,
    ...(info ? { name: info.name, idserial: info.idserial, balance: info.balance } : {}),
  };
}

export async function fetchCampusCardInfo(
  session: SessionContext,
  forceRefresh = false,
): Promise<CampusCardInfo> {
  const payment = await fetchCampusCardPaymentCode(session, forceRefresh);
  return {
    name: payment.name ?? session.identity.realName,
    idserial: payment.idserial ?? session.identity.username,
    balance: payment.balance ?? '0.00',
    openid: session.state.finServ?.openid ?? null,
  };
}

export async function fetchCampusCardRecords(
  session: SessionContext,
  params: { beginDate: string; endDate: string; tradeType?: string },
): Promise<unknown[]> {
  const openid = await ensureFinServOpenId(session);
  await session.http
    .get(
      `${FIN_SERV_BASE}/selftrade/openQueryCardSelfTrade?openid=${encodeURIComponent(openid)}&displayflag=1&id=4`,
      { headers: { 'User-Agent': CampusEndpoints.chaoxingUserAgent } },
    )
    .catch(() => {});

  const res = await dkywPost(
    session,
    '/selftrade/queryCardSelfTradeList',
    {
      beginDate: params.beginDate,
      endDate: params.endDate,
      tradeType: params.tradeType ?? '',
    },
    '查询消费流水',
    false,
    {
      includeOpenIdInPayload: true,
      refererPath: '/selftrade/openQueryCardSelfTrade?openid={openid}&displayflag=1&id=4',
      idempotent: true,
    },
  );
  if (res.success === true) {
    if (Array.isArray(res.resultData)) return res.resultData;
    if (res.resultData && typeof res.resultData === 'object') {
      const firstArray = Object.values(res.resultData as Record<string, unknown>).find((v) =>
        Array.isArray(v),
      );
      if (Array.isArray(firstArray)) return firstArray;
    }
    return [];
  }
  if (Array.isArray(res.data)) return res.data;
  if (Array.isArray(res.records)) return res.records;
  return [];
}

// ============================================================================
// Dormitory
// ============================================================================

export async function fetchDormitoryInfo(session: SessionContext): Promise<DormitoryInfo> {
  const getBed = () =>
    session.http.get(`${CampusEndpoints.dormitoryBaseUrl}/wap/menu/gygl/ssap/client/stu/wyDorm?_t_s_=${Date.now()}`, {
      followRedirects: false,
      headers: {
        'User-Agent': CampusEndpoints.chaoxingUserAgent,
        Referer: `${CampusEndpoints.dormitoryBaseUrl}/wap/main/welcome`,
      },
    });
  let res = await getBed();
  if (!isBedHtmlValid(res.statusCode, res.body)) {
    await session.http.get(DORM_OAUTH_URL, {
      headers: { 'User-Agent': CampusEndpoints.chaoxingUserAgent },
    });
    res = await getBed();
    if (!isBedHtmlValid(res.statusCode, res.body)) {
      throw new SessionExpiredError('宿舍信息会话已过期，请重新登录');
    }
  }
  return parseDormitoryHtml(res.body);
}

// ============================================================================
// Electricity (fin-serv.hunau.edu.cn)
// ============================================================================

async function ensureElePaySession(session: SessionContext): Promise<string> {
  const openid = await ensureFinServOpenId(session);
  await session.http
    .get(`${FIN_SERV_BASE}/elepay/openElePay?openid=${encodeURIComponent(openid)}&displayflag=1&id=30`, {
      headers: { 'User-Agent': CampusEndpoints.chaoxingUserAgent },
    })
    .catch(() => {});
  return openid;
}

export async function fetchElectricityAreas(session: SessionContext): Promise<unknown[]> {
  await ensureElePaySession(session);
  const res = await dkywPost(session, '/channel/getXiaoQuList', { factorycode: FACTORY_CODE }, '获取电费校区列表');
  return extractDkywList(res, ['schoolList', 'schoollist'], 'getAreas');
}

export async function fetchElectricityBuildings(session: SessionContext, areaName: string): Promise<unknown[]> {
  await ensureElePaySession(session);
  const res = await dkywPost(
    session,
    '/channel/queryBuildingList',
    { factorycode: FACTORY_CODE, schoolid: areaName },
    '获取楼栋列表',
  );
  return extractDkywList(res, ['buildingList', 'buildinglist'], 'getBuildings');
}

export async function fetchElectricityFloors(
  session: SessionContext,
  areaName: string,
  buildingName: string,
): Promise<unknown[]> {
  await ensureElePaySession(session);
  const res = await dkywPost(
    session,
    '/elepay/queryFloor',
    { factorycode: FACTORY_CODE, area: areaName, build: buildingName },
    '获取楼层列表',
  );
  return extractDkywList(res, ['floorList', 'floorlist'], 'getFloors');
}

export async function fetchElectricityRooms(
  session: SessionContext,
  areaName: string,
  buildingName: string,
): Promise<unknown[]> {
  await ensureElePaySession(session);
  const res = await dkywPost(
    session,
    '/channel/queryRoomList',
    { factorycode: FACTORY_CODE, schoolid: areaName, buildingid: buildingName },
    '获取房间列表',
  );
  return extractDkywList(res, ['roomList', 'roomlist'], 'getRooms');
}

export async function fetchElectricityBalance(
  session: SessionContext,
  params: { areaName: string; buildingName: string; roomId: string; mertype: string },
): Promise<Record<string, unknown>> {
  await ensureElePaySession(session);
  const res = await dkywPost(
    session,
    '/channel/queryEleAccDetail',
    {
      schoolid: params.areaName,
      buildingid: params.buildingName,
      roomid: params.roomId,
      mertype: params.mertype,
      factorycode: FACTORY_CODE,
    },
    '查询电费余额',
  );
  if (res.success === false) {
    throw new CampusError(String(res.message ?? res.msg ?? '获取电费余额失败'), 400, 'electricity_balance_failed');
  }
  const result =
    res.resultData && typeof res.resultData === 'object' && !Array.isArray(res.resultData)
      ? (res.resultData as Record<string, unknown>)
      : res;
  return {
    ...result,
    areaName: params.areaName,
    buildingName: params.buildingName,
    roomId: params.roomId,
    mertype: params.mertype,
    updatedAt: new Date().toISOString(),
  };
}

export async function preorderElectricity(
  session: SessionContext,
  params: {
    areaName: string;
    buildingName: string;
    roomId: string;
    roomName?: string;
    mertype: string;
    amount: number;
  },
): Promise<{ success: boolean }> {
  const openid = await ensureElePaySession(session);
  if (params.amount <= 0) {
    throw new CampusError('充值金额必须大于 0', 400, 'bad_request');
  }
  let idserial = session.state.finServ?.idserial;
  if (!idserial) {
    const info = await fetchCampusCardInfo(session);
    idserial = info.idserial;
  }

  await dkywPost(
    session,
    '/myaccount/userlastbind',
    {
      payinfo: { elepayWay: '2' },
      eleinfo: {
        schoolid: params.areaName,
        buildingid: params.buildingName,
        roomid: params.roomId,
        factorycode: FACTORY_CODE,
      },
      idserial,
    },
    '绑定电费房间',
  );

  const res = await dkywPost(
    session,
    '/elepay/createPreThirdTrade',
    {
      payamt: Math.round(params.amount).toString(),
      openid,
      idserial,
      factorycode: FACTORY_CODE,
      buildingid: params.buildingName,
      roomid: params.roomId,
      schoolid: params.areaName,
      payWay: '2',
      mertype: params.mertype,
    },
    '电费充值下单',
  );
  const success =
    res.success === true ||
    res.success === 'true' ||
    res.code === '0' ||
    res.code === 0 ||
    (res.resultData !== undefined && res.resultData !== null);
  if (!success) {
    throw new CampusError(String(res.message ?? res.msg ?? '电费充值失败'), 400, 'electricity_preorder_failed');
  }
  return { success: true };
}
