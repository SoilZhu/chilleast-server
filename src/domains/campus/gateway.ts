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

async function ensureFinServOpenId(session: SessionContext, force = false): Promise<string> {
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
): Promise<Record<string, unknown>> {
  const openid = await ensureFinServOpenId(session, isRetry);
  const fullPayload = { ...payload, openid: payload.openid ?? openid };
  const encrypted = DkywCrypto.encryptPayload(fullPayload);

  const res = await session.http.postForm(
    `${FIN_SERV_BASE}${path}`,
    { datajson: encrypted },
    {
      headers: {
        'User-Agent': CampusEndpoints.chaoxingUserAgent,
        'X-Requested-With': 'XMLHttpRequest',
        Referer: `${FIN_SERV_BASE}/elepay/openElePay?openid=${encodeURIComponent(openid)}&displayflag=1&id=30`,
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
      return dkywPost(session, path, payload, actionLabel, true);
    }
    throw new UpstreamChangedError(`${actionLabel}响应格式异常`);
  }

  const map = decrypted as Record<string, unknown>;
  const msg = String(map.message ?? map.msg ?? '');
  if (
    !isRetry &&
    ['openid无效', '页面丢失', '未登录', '会话过期', '资源受限'].some((m) => msg.includes(m))
  ) {
    return dkywPost(session, path, payload, actionLabel, true);
  }
  return map;
}

// ============================================================================
// Campus Card & Transactions
// ============================================================================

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
  const res = await session.http.get(
    `${FIN_SERV_BASE}/virtualcard/openVirtualCard?openid=${encodeURIComponent(openid)}`,
    { headers: { 'User-Agent': CampusEndpoints.chaoxingUserAgent } },
  );
  if (isCampusCardErrorHtml(res.body, res.finalUri, 'qrcode')) {
    const freshOpenid = await ensureFinServOpenId(session, true);
    const retryRes = await session.http.get(
      `${FIN_SERV_BASE}/virtualcard/openVirtualCard?openid=${encodeURIComponent(freshOpenid)}`,
      { headers: { 'User-Agent': CampusEndpoints.chaoxingUserAgent } },
    );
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
  let idserial = session.state.finServ?.idserial;
  if (!idserial) {
    const info = await fetchCampusCardInfo(session);
    idserial = info.idserial;
  }
  const res = await dkywPost(
    session,
    '/consume/queryConsumeRecord',
    {
      idserial,
      beginDate: params.beginDate,
      endDate: params.endDate,
      tradeType: params.tradeType ?? '',
      pageNum: 1,
      pageSize: 50,
    },
    '查询消费流水',
  );
  if (Array.isArray(res.data)) return res.data;
  if (Array.isArray(res.records)) return res.records;
  return [];
}

// ============================================================================
// Dormitory
// ============================================================================

export async function fetchDormitoryInfo(session: SessionContext): Promise<DormitoryInfo> {
  const bedUrl = `${CampusEndpoints.dormitoryBaseUrl}/wap/menu/gygl/ssap/client/stu/wyDorm`;
  let res = await session.http.get(bedUrl, {
    headers: { 'User-Agent': CampusEndpoints.chaoxingUserAgent },
  });
  if (!isBedHtmlValid(res.statusCode, res.body)) {
    await session.http.get(DORM_OAUTH_URL, {
      headers: { 'User-Agent': CampusEndpoints.chaoxingUserAgent },
    });
    res = await session.http.get(bedUrl, {
      headers: { 'User-Agent': CampusEndpoints.chaoxingUserAgent },
    });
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
  const res = await dkywPost(session, '/elepay/queryArea', { factorycode: FACTORY_CODE }, '获取电费校区列表');
  return Array.isArray(res.data) ? res.data : [];
}

export async function fetchElectricityBuildings(session: SessionContext, areaName: string): Promise<unknown[]> {
  await ensureElePaySession(session);
  const res = await dkywPost(
    session,
    '/elepay/queryBuild',
    { factorycode: FACTORY_CODE, area: areaName },
    '获取楼栋列表',
  );
  return Array.isArray(res.data) ? res.data : [];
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
  return Array.isArray(res.data) ? res.data : [];
}

export async function fetchElectricityRooms(
  session: SessionContext,
  areaName: string,
  buildingName: string,
): Promise<unknown[]> {
  await ensureElePaySession(session);
  const res = await dkywPost(
    session,
    '/elepay/queryRoom',
    { factorycode: FACTORY_CODE, area: areaName, build: buildingName },
    '获取房间列表',
  );
  return Array.isArray(res.data) ? res.data : [];
}

export async function fetchElectricityBalance(
  session: SessionContext,
  params: { areaName: string; buildingName: string; roomId: string; mertype: string },
): Promise<Record<string, unknown>> {
  await ensureElePaySession(session);
  const res = await dkywPost(
    session,
    '/elepay/queryRoomElec',
    {
      factorycode: FACTORY_CODE,
      area: params.areaName,
      build: params.buildingName,
      roomid: params.roomId,
      mertype: params.mertype,
    },
    '查询电费余额',
  );
  const data = (res.data ?? res) as Record<string, unknown>;
  const balance = Number(data.balance ?? data.elec ?? data.remain ?? 0) || 0;
  return {
    balance,
    roomName: String(data.roomName ?? data.room ?? params.roomId),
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
  await ensureElePaySession(session);
  if (params.amount <= 0) {
    throw new CampusError('充值金额必须大于 0', 400, 'bad_request');
  }
  const res = await dkywPost(
    session,
    '/elepay/createPreThirdTrade',
    {
      factorycode: FACTORY_CODE,
      area: params.areaName,
      build: params.buildingName,
      roomid: params.roomId,
      roomname: params.roomName ?? params.roomId,
      mertype: params.mertype,
      money: String(params.amount),
    },
    '电费充值下单',
  );
  if (res.success === false) {
    throw new CampusError(String(res.message ?? res.msg ?? '电费充值失败'), 400, 'electricity_preorder_failed');
  }
  return { success: true };
}
