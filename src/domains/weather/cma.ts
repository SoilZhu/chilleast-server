import {
  NetworkFailureError,
  UpstreamChangedError,
} from '../../core/errors';
import { alternateWeatherLocations } from './locations';
import { fetchWeatherComSnapshot } from './weather_com';
import type {
  WeatherAlarm,
  WeatherCurrent,
  WeatherDaily,
  WeatherLocationRecord,
  WeatherSnapshot,
} from './types';

const CMA_BASE_URL = 'https://weather.cma.cn';
const CACHE_TTL_MS = 30 * 60 * 1000;

interface CacheEntry {
  snapshot: WeatherSnapshot;
  expiresAt: number;
}

const cache = new Map<string, CacheEntry>();

function asNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function asString(value: unknown): string {
  return value == null ? '' : String(value).trim();
}

function asRecord(value: unknown): Record<string, unknown> {
  return value != null && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : {};
}

function parseChinaDateTime(value: unknown): string {
  const raw = asString(value);
  if (!raw) return new Date().toISOString();
  const normalized = raw.replaceAll('/', '-').replace(' ', 'T');
  const parsed = new Date(`${normalized}+08:00`);
  return Number.isNaN(parsed.getTime())
    ? new Date().toISOString()
    : parsed.toISOString();
}

function todayChina(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function normalizeDate(value: unknown): string {
  const raw = asString(value);
  if (!raw) return '';
  return raw.replaceAll('/', '-');
}

function isFreshForecast(daily: WeatherDaily[]): boolean {
  const today = todayChina();
  return daily.some((day) => day.date >= today);
}

export function parseCmaWeather(
  data: Record<string, unknown>,
  location: WeatherLocationRecord,
  days = 7,
): WeatherSnapshot {
  const rawNow = asRecord(data['now']);
  const rawLocation = asRecord(data['location']);
  const rawDaily = Array.isArray(data['daily'])
    ? (data['daily'] as unknown[])
    : [];
  const rawAlarms = Array.isArray(data['alarm'])
    ? (data['alarm'] as unknown[])
    : [];

  const daily: WeatherDaily[] = rawDaily
    .filter((item): item is Record<string, unknown> => item != null && typeof item === 'object')
    .map((item) => ({
      date: normalizeDate(item['date']),
      high: asNumber(item['high']),
      low: asNumber(item['low']),
      dayText: asString(item['dayText']),
      nightText: asString(item['nightText']),
      dayCode: asNumber(item['dayCode']),
      nightCode: asNumber(item['nightCode']),
      dayWindDirection: asString(item['dayWindDirection']),
      dayWindScale: asString(item['dayWindScale']),
      nightWindDirection: asString(item['nightWindDirection']),
      nightWindScale: asString(item['nightWindScale']),
    }))
    .filter((day) => day.date.length > 0);

  const today = daily[0];
  const current: WeatherCurrent = {
    temperature: asNumber(rawNow['temperature']),
    feelsLike: asNumber(rawNow['feelst']),
    condition: today?.dayText || today?.nightText || '',
    conditionCode: today?.dayCode ?? today?.nightCode ?? null,
    humidity: asNumber(rawNow['humidity']),
    windDirection: asString(rawNow['windDirection']),
    windScale: asString(rawNow['windScale']),
    windSpeed: asNumber(rawNow['windSpeed']),
    pressure: asNumber(rawNow['pressure']),
    precipitation: asNumber(rawNow['precipitation']),
  };

  const alarms: WeatherAlarm[] = rawAlarms
    .filter((item): item is Record<string, unknown> => item != null && typeof item === 'object')
    .map((item) => ({
      id: asString(item['id']),
      title: asString(item['title'] ?? item['headline']),
      type: asString(item['type']),
      level: asString(item['level']),
      description: asString(item['description']),
      effective: parseChinaDateTime(item['effective']),
    }));

  const effectiveDays = Math.max(1, Math.min(7, days));
  const slicedDaily = daily.slice(0, effectiveDays);
  const fresh = isFreshForecast(slicedDaily) || isFreshForecast(daily);

  return {
    location: {
      ...location,
      stationId: asString(rawLocation['id']) || location.stationId,
      stationName: asString(rawLocation['name']) || location.stationName,
    },
    current,
    daily: fresh ? slicedDaily : [],
    alarms,
    updatedAt: parseChinaDateTime(data['lastUpdate']),
    source: 'weather.cma.cn',
    stale: false,
    forecastAvailable: fresh,
  };
}

async function fetchCmaSnapshot(
  location: WeatherLocationRecord,
  days: number,
  forceRefresh: boolean,
): Promise<WeatherSnapshot> {
  const key = location.stationId;
  const cached = cache.get(key);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return {
      ...cached.snapshot,
      daily: cached.snapshot.daily.slice(0, Math.max(1, Math.min(7, days))),
    };
  }

  const url = `${CMA_BASE_URL}/api/weather/view?stationid=${encodeURIComponent(location.stationId)}`;
  let response: Response;
  try {
    response = await fetch(url, {
      headers: {
        Accept: 'application/json',
        Referer: `${CMA_BASE_URL}/`,
        'User-Agent': 'Mozilla/5.0 ChillEastWeather/1.0',
      },
    });
  } catch (error) {
    if (cached) {
      return {
        ...cached.snapshot,
        daily: cached.snapshot.daily.slice(0, Math.max(1, Math.min(7, days))),
        stale: true,
      };
    }
    throw new NetworkFailureError('天气数据请求失败', 'weather_network', error);
  }

  if (!response.ok) {
    if (cached) {
      return {
        ...cached.snapshot,
        daily: cached.snapshot.daily.slice(0, Math.max(1, Math.min(7, days))),
        stale: true,
      };
    }
    throw new NetworkFailureError(
      `天气服务返回 HTTP ${response.status}`,
      'weather_http',
    );
  }

  let json: unknown;
  try {
    json = await response.json();
  } catch (error) {
    throw new UpstreamChangedError('天气服务返回了无法解析的数据', 'weather_parse', error);
  }

  const map = json && typeof json === 'object' ? (json as Record<string, unknown>) : {};
  if (map['code'] !== 0 || !map['data'] || typeof map['data'] !== 'object') {
    if (cached) {
      return {
        ...cached.snapshot,
        daily: cached.snapshot.daily.slice(0, Math.max(1, Math.min(7, days))),
        stale: true,
      };
    }
    throw new UpstreamChangedError('天气服务返回异常数据', 'weather_upstream');
  }

  const snapshot = parseCmaWeather(
    map['data'] as Record<string, unknown>,
    location,
    days,
  );
  cache.set(key, {
    snapshot,
    expiresAt: Date.now() + CACHE_TTL_MS,
  });
  return snapshot;
}

/**
 * 官方 CMA 数据源。
 *
 * 部分 CMA 城市站点的日预报会滞后（例如长沙 57687 当前仍返回旧日期），
 * 因此在同一城市内按候补站点重试，直到拿到日期有效的日预报。
 */
export async function fetchWeatherSnapshot(
  location: WeatherLocationRecord,
  days = 7,
  forceRefresh = false,
): Promise<WeatherSnapshot> {
  // 中国天气网按行政区划代码提供区级数据；优先使用它，失败后再回退到
  // HTTPS 的 CMA 站点接口。
  try {
    return await fetchWeatherComSnapshot(location, days);
  } catch {
    // Fall through to the CMA source.
  }

  const candidates = [location, ...alternateWeatherLocations(location)];
  let first: WeatherSnapshot | null = null;

  for (const candidate of candidates) {
    try {
      const snapshot = await fetchCmaSnapshot(candidate, days, forceRefresh);
      if (!first) first = snapshot;
      if (snapshot.forecastAvailable) return snapshot;
    } catch {
      // 继续尝试同城其他候选站点。
    }
  }

  if (first) return first;
  throw new UpstreamChangedError('无法获取 CMA 天气数据', 'weather_unavailable');
}
