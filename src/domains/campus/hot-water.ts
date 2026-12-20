import { CampusEndpoints } from '../../core/endpoints';
import {
  CampusError,
  NetworkFailureError,
  SessionExpiredError,
  UpstreamChangedError,
} from '../../core/errors';
import type { SessionContext } from '../../core/session';
import { ensureFinServOpenId } from './gateway';

const FIN_SERV_BASE = CampusEndpoints.finServBaseUrl;
const HOT_WATER_REFERER_PATH = '/waterpage/waterHomePage';
const OPEN_VALVE_PATH = '/boiling/termcodeOpenValve';
const END_USE_PATH = '/boiling/endUse';
const RECORDS_PATH = '/bathroom/getUseWaterRecord';

const SESSION_EXPIRED_MARKERS = [
  'openid无效',
  '页面丢失',
  '未登录',
  '会话过期',
  '资源受限',
  'cas/login',
  '统一身份认证',
];

const OFFLINE_HINTS = [
  '离线',
  '掉线',
  '不在线',
  '未启动',
  '采集',
  '故障',
  '超时',
  '连接',
  '无响应',
  '通讯',
];

export type HotWaterValveErrorType = 'busy' | 'offline' | 'unknown';

export interface HotWaterValveResult {
  poscode: string;
  posname: string;
}

export interface HotWaterRecord {
  poscode: string;
  beginTime: string;
  duration: string;
  amount: string;
}

function looksExpired(raw: string): boolean {
  return raw.length > 0 && SESSION_EXPIRED_MARKERS.some((marker) => raw.includes(marker));
}

export function classifyHotWaterOpenFailure(
  cmdrecno: string,
  message: string,
): HotWaterValveErrorType {
  if (cmdrecno === '-1') return 'offline';
  if (cmdrecno === '9') return 'busy';

  if (message.includes('使用') || message.includes('占用') || message.includes('有人')) {
    return 'busy';
  }
  if (OFFLINE_HINTS.some((hint) => message.includes(hint))) {
    return 'offline';
  }
  return 'unknown';
}

function hotWaterFailureText(type: HotWaterValveErrorType, message: string): string {
  switch (type) {
    case 'busy':
      return '该设备正在被使用，请稍后再试或换一台设备';
    case 'offline':
      return '设备掉线或学校采集服务异常，与你的操作无关，请稍后重试';
    case 'unknown':
      return message.length > 0 ? message : '开阀失败，请检查设备号后重试';
  }
}

export function extractHotWaterResultData(data: unknown): Record<string, unknown> {
  let payload = data;
  if (typeof payload === 'string') {
    try {
      payload = JSON.parse(payload);
    } catch {
      // Handled by object check below.
    }
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new UpstreamChangedError('服务器返回格式异常，请稍后重试');
  }

  const map = payload as Record<string, unknown>;
  if (map.success === false || map.success === 'false') {
    const message = String(map.message ?? map.msg ?? '');
    throw new CampusError(message.length > 0 ? message : '请求失败，请稍后重试', 400, 'hot_water_error');
  }

  const result = map.resultData;
  if (result && typeof result === 'object' && !Array.isArray(result)) {
    return result as Record<string, unknown>;
  }
  if (typeof result === 'string' && result.length > 0) {
    try {
      const parsed = JSON.parse(result);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Fallback to outer map.
    }
  }
  return map;
}

export function parseHotWaterOpenValveResponse(
  data: unknown,
  fallbackPoscode = '',
): HotWaterValveResult {
  const result = extractHotWaterResultData(data);
  const code = String(result.returncode ?? '');
  if (code !== 'SUCCESS') {
    const message = String(result.returnmsg ?? result.message ?? '');
    const cmdrecno = String(result.cmdrecno ?? '');
    const type = classifyHotWaterOpenFailure(cmdrecno, message);
    throw new CampusError(hotWaterFailureText(type, message), 400, type);
  }
  const poscode = String(result.poscode ?? '');
  return {
    poscode: poscode.length > 0 ? poscode : fallbackPoscode,
    posname: String(result.posname ?? ''),
  };
}

export function parseHotWaterEndUseResponse(data: unknown): void {
  const result = extractHotWaterResultData(data);
  const code = String(result.returncode ?? '');
  if (code !== 'SUCCESS') {
    const message = String(result.returnmsg ?? result.message ?? '');
    throw new CampusError(
      message.length > 0 ? message : '结束使用失败，请稍后重试',
      400,
      'hot_water_error',
    );
  }
}

export function parseHotWaterRecordsResponse(data: unknown): HotWaterRecord[] {
  const result = extractHotWaterResultData(data);
  const list = result.data;
  if (!Array.isArray(list)) return [];
  return list
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      poscode: String(item.poscode ?? ''),
      beginTime: String(item.beginTime ?? item.begintimestr ?? ''),
      duration: String(item.duration ?? item.sumtimestr ?? ''),
      amount: String(item.amount ?? item.txamtstr ?? ''),
    }));
}

async function finServPostForm(
  session: SessionContext,
  path: string,
  payload: Record<string, string>,
  isRetry = false,
  idempotent = false,
): Promise<unknown> {
  const openid = await ensureFinServOpenId(session, isRetry);
  const url = `${FIN_SERV_BASE}${path}`;
  const res = await session.http.postForm(
    url,
    { openid, ...payload },
    {
      idempotent,
      headers: {
        'User-Agent': CampusEndpoints.chaoxingUserAgent,
        Accept: 'application/json, text/javascript, */*; q=0.01',
        'Accept-Language': 'zh-CN,zh;q=0.9',
        'X-Requested-With': 'XMLHttpRequest',
        Referer: `${FIN_SERV_BASE}${HOT_WATER_REFERER_PATH}?openid=${encodeURIComponent(openid)}`,
      },
    },
  );

  if (res.statusCode >= 500) {
    throw new NetworkFailureError(`网络请求失败 (${path}): HTTP ${res.statusCode}`);
  }

  let data: unknown = res.body;
  if (typeof res.body === 'string') {
    try {
      data = JSON.parse(res.body);
    } catch {
      // Keep raw string for expiry check / upstream error.
    }
  }

  const textForCheck = typeof data === 'string' ? data : JSON.stringify(data ?? '');
  if (looksExpired(textForCheck) || looksExpired(res.body)) {
    if (!isRetry) {
      return finServPostForm(session, path, payload, true);
    }
    throw new SessionExpiredError('校园卡会话已过期，请重新登录后重试');
  }

  return data;
}

export async function startHotWater(
  session: SessionContext,
  poscode: string,
): Promise<HotWaterValveResult> {
  const data = await finServPostForm(session, OPEN_VALVE_PATH, { poscode });
  return parseHotWaterOpenValveResponse(data, poscode);
}

export async function stopHotWater(
  session: SessionContext,
  poscode: string,
): Promise<{ success: boolean }> {
  const data = await finServPostForm(session, END_USE_PATH, { poscode });
  parseHotWaterEndUseResponse(data);
  return { success: true };
}

export async function fetchHotWaterRecords(
  session: SessionContext,
): Promise<HotWaterRecord[]> {
  const data = await finServPostForm(session, RECORDS_PATH, {}, false, true);
  return parseHotWaterRecordsResponse(data);
}
