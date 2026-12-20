import { NetworkFailureError, UpstreamChangedError } from '../../core/errors';
import { HttpRetryPolicy } from '../../core/http-retry';

export const CAMPUS_BUS_DEFAULT_BASE_URL = 'https://bus.jingzhixx.com';

export interface CampusBusRawPoint {
  busId: number;
  lat: number;
  lng: number;
  status: number;
  age: number;
  stale: boolean;
  direct: number | null;
  speed: number | null;
  updatedAt: number | null;
}

export interface CampusBusSnapshot {
  rawPoints: CampusBusRawPoint[];
  offlineBusIds: number[];
  serverTime: number | null;
  serviceStart: string | null;
  serviceEnd: string | null;
  serviceHoursText: string;
}

function asInt(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === 'string') {
    const n = Number.parseInt(value, 10);
    return Number.isNaN(n) ? null : n;
  }
  return null;
}

function asDouble(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const n = Number.parseFloat(value);
    return Number.isNaN(n) ? null : n;
  }
  return null;
}

export function parseCampusBusSnapshot(json: Record<string, unknown>): CampusBusSnapshot {
  const data = json.data;
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new UpstreamChangedError('Missing data object in busGps response');
  }
  const dataObj = data as Record<string, unknown>;
  const gpsList = dataObj.gps_data;
  if (!Array.isArray(gpsList)) {
    throw new UpstreamChangedError('Missing gps_data list in busGps response');
  }

  const rawPoints: CampusBusRawPoint[] = [];
  for (const item of gpsList) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    rawPoints.push({
      busId: asInt(obj.bus_id) ?? -1,
      lat: asDouble(obj.lat) ?? Number.NaN,
      lng: asDouble(obj.lng) ?? Number.NaN,
      status: asInt(obj.status) ?? -1,
      age: asDouble(obj.age) ?? Number.POSITIVE_INFINITY,
      stale: obj.stale === true || obj.stale === 1,
      direct: asDouble(obj.direct),
      speed: asDouble(obj.speed),
      updatedAt: asDouble(obj.updated_at),
    });
  }

  const offlineSet = new Set<number>();
  if (Array.isArray(dataObj.offline_buses)) {
    for (const entry of dataObj.offline_buses) {
      if (typeof entry === 'number' && Number.isFinite(entry)) {
        offlineSet.add(Math.trunc(entry));
      } else if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
        const obj = entry as Record<string, unknown>;
        const id = asInt(obj.bus_id ?? obj.id);
        if (id !== null) offlineSet.add(id);
      }
    }
  }

  let serviceStart: string | null = null;
  let serviceEnd: string | null = null;
  if (dataObj.service_time && typeof dataObj.service_time === 'object' && !Array.isArray(dataObj.service_time)) {
    const st = dataObj.service_time as Record<string, unknown>;
    serviceStart = st.start != null ? String(st.start) : null;
    serviceEnd = st.end != null ? String(st.end) : null;
  }

  const serviceHoursText =
    serviceStart && serviceEnd ? `${serviceStart} – ${serviceEnd}` : '07:00 – 21:30';

  return {
    rawPoints,
    offlineBusIds: Array.from(offlineSet),
    serverTime: asDouble(dataObj.server_time),
    serviceStart,
    serviceEnd,
    serviceHoursText,
  };
}

export async function fetchCampusBusLiveGps(
  baseUrl = CAMPUS_BUS_DEFAULT_BASE_URL,
  retryPolicy = HttpRetryPolicy.idempotentRead,
): Promise<CampusBusSnapshot> {
  const normalized = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl;
  const url = `${normalized}/index.php/api/device/busGps`;

  let attempt = 0;
  let res: Response;
  while (true) {
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: {
          'Cache-Control': 'no-cache',
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(8_000),
      });
    } catch (err) {
      if (retryPolicy.shouldRetryError(err, attempt, 'POST')) {
        attempt++;
        await new Promise((r) => setTimeout(r, retryPolicy.computeDelayMs(attempt - 1)));
        continue;
      }
      throw new NetworkFailureError('获取校车实时位置失败', 'network_failure', err);
    }

    if (retryPolicy.shouldRetryStatus(res.status, attempt, 'POST')) {
      await res.arrayBuffer().catch(() => {});
      attempt++;
      await new Promise((r) =>
        setTimeout(r, retryPolicy.computeDelayMs(attempt - 1, { retryAfterHeader: res.headers.get('retry-after') })),
      );
      continue;
    }
    break;
  }

  if (!res.ok) {
    throw new NetworkFailureError(`获取校车实时位置失败: HTTP ${res.status}`);
  }

  let json: unknown;
  try {
    json = await res.json();
  } catch (err) {
    throw new UpstreamChangedError('校车数据格式异常', 'upstream_changed', err);
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) {
    throw new UpstreamChangedError('Unexpected non-object busGps payload');
  }
  return parseCampusBusSnapshot(json as Record<string, unknown>);
}
