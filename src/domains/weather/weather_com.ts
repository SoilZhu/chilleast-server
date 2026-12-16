import { NetworkFailureError, UpstreamChangedError } from '../../core/errors';
import type {
  WeatherAlarm,
  WeatherCurrent,
  WeatherDaily,
  WeatherLocationRecord,
  WeatherSnapshot,
} from './types';

const WEATHER_COM_BASE_URL = 'http://d1.weather.com.cn';
const WEATHER_COM_REFERER = 'http://www.weather.com.cn/';
const WEATHER_COM_CACHE_TTL_MS = 30 * 60 * 1000;

interface WeatherComCacheEntry {
  snapshot: WeatherSnapshot;
  expiresAt: number;
}

const weatherComCache = new Map<string, WeatherComCacheEntry>();

function extractJsonObject(text: string, variable: string): unknown {
  const marker = `var ${variable} =`;
  const markerIndex = text.indexOf(marker);
  if (markerIndex < 0) return null;
  const start = text.indexOf('{', markerIndex + marker.length);
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const char = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === '\\') {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }
    if (char === '"') {
      inString = true;
      continue;
    }
    if (char === '{') depth += 1;
    if (char === '}') {
      depth -= 1;
      if (depth === 0) {
        try {
          return JSON.parse(text.slice(start, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value != null && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : {};
}

function asString(value: unknown): string {
  return value == null ? '' : String(value).trim();
}

function asNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function conditionCode(value: unknown): number | null {
  const digits = asString(value).replace(/[^0-9]/g, '');
  if (!digits) return null;
  const parsed = Number.parseInt(digits, 10);
  return Number.isFinite(parsed) ? parsed : null;
}

const conditionTexts: Record<number, string> = {
  0: '晴',
  1: '多云',
  2: '阴',
  3: '阵雨',
  4: '雷阵雨',
  5: '雷阵雨伴有冰雹',
  6: '雨夹雪',
  7: '小雨',
  8: '中雨',
  9: '大雨',
  10: '暴雨',
  11: '大暴雨',
  12: '特大暴雨',
  13: '阵雪',
  14: '小雪',
  15: '中雪',
  16: '大雪',
  17: '暴雪',
  18: '雾',
  19: '冻雨',
  20: '沙尘暴',
  29: '浮尘',
  30: '扬沙',
  31: '强沙尘暴',
  53: '霾',
};

function textForCode(code: number | null): string {
  return code == null ? '' : (conditionTexts[code] ?? '');
}

function dateFromMonthDay(value: string): string {
  const parts = value.split('/');
  if (parts.length !== 2) return value;
  const month = Number.parseInt(parts[0]!, 10);
  const day = Number.parseInt(parts[1]!, 10);
  if (!Number.isFinite(month) || !Number.isFinite(day)) return value;
  const now = new Date();
  const date = new Date(Date.UTC(now.getUTCFullYear(), month - 1, day));
  // Only M/D is available. When viewing December, a January forecast belongs
  // to next year rather than the current year.
  if (month < now.getUTCMonth() + 1 - 6) {
    date.setUTCFullYear(now.getUTCFullYear() + 1);
  }
  return date.toISOString().slice(0, 10);
}

function updatedAtFrom(dataSK: Record<string, unknown>): string {
  const date = asString(dataSK['date']);
  const time = asString(dataSK['time']);
  if (date && time) {
    const parsed = new Date(`${date.replaceAll('/', '-')}T${time}:00+08:00`);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  if (time) {
    const parsed = new Date(`${new Date().toISOString().slice(0, 10)}T${time}:00+08:00`);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  return new Date().toISOString();
}

/**
 * Parses China Weather Network's public browser script. The endpoint is the
 * official site's JSON-in-JS data file and is used as the district-precision
 * API source; CMA is the HTTPS fallback.
 */
export function parseWeatherCom(
  text: string,
  location: WeatherLocationRecord,
  days = 7,
): WeatherSnapshot {
  const dataSK = asRecord(extractJsonObject(text, 'dataSK'));
  const cityDZ = asRecord(extractJsonObject(text, 'cityDZ'));
  const weatherInfo = asRecord(cityDZ['weatherinfo']);
  const fc = asRecord(extractJsonObject(text, 'fc'));
  const alarmDZ = asRecord(extractJsonObject(text, 'alarmDZ'));

  const rawDaily = Array.isArray(fc['f']) ? (fc['f'] as unknown[]) : [];
  const daily: WeatherDaily[] = rawDaily
    .filter((item): item is Record<string, unknown> => item != null && typeof item === 'object')
    .map((item) => {
      const dayCode = asNumber(item['fa']);
      const nightCode = asNumber(item['fb']);
      return {
        date: dateFromMonthDay(asString(item['fi'])),
        high: asNumber(item['fc']),
        low: asNumber(item['fd']),
        dayText: textForCode(dayCode),
        nightText: textForCode(nightCode),
        dayCode,
        nightCode,
        dayWindDirection: asString(item['fe']),
        dayWindScale: asString(item['fg']),
        nightWindDirection: asString(item['ff']),
        nightWindScale: asString(item['fh']),
      };
    })
    .filter((item) => item.date.length > 0);

  const rawAlarms = Array.isArray(alarmDZ['w']) ? (alarmDZ['w'] as unknown[]) : [];
  const alarms: WeatherAlarm[] = rawAlarms
    .filter((item): item is Record<string, unknown> => item != null && typeof item === 'object')
    .map((item) => ({
      id: asString(item['w10']),
      title: asString(item['w13'] ?? item['w5']),
      type: asString(item['w5']),
      level: asString(item['w7']),
      description: asString(item['w9']),
      effective: (() => {
        const raw = asString(item['w8']);
        if (!raw) return new Date().toISOString();
        const parsed = new Date(`${raw.replace(' ', 'T')}:00+08:00`);
        return Number.isNaN(parsed.getTime()) ? raw : parsed.toISOString();
      })(),
    }));

  const temperature = asNumber(dataSK['temp']);
  const code = conditionCode(dataSK['weathercode']);
  const condition =
    asString(dataSK['weather']) ||
    asString(weatherInfo['weather']) ||
    textForCode(code);
  const current: WeatherCurrent = {
    temperature,
    feelsLike: null,
    condition,
    conditionCode: code,
    humidity: asNumber(asString(dataSK['SD']).replace('%', '')),
    windDirection: asString(dataSK['WD']),
    windScale: asString(dataSK['WS']),
    windSpeed: null,
    pressure: asNumber(dataSK['qy']),
    precipitation: asNumber(dataSK['rain']),
  };
  const cityTemp = asString(weatherInfo['temp']);
  const cityTempNumber = asNumber(cityTemp.replace(/[^0-9.-]/g, ''));

  return {
    location: { ...location, precision: 'district' },
    current:
      temperature == null && cityTempNumber != null
        ? { ...current, temperature: cityTempNumber }
        : current,
    daily: daily.slice(0, Math.max(1, Math.min(7, days))),
    alarms,
    updatedAt: updatedAtFrom(dataSK),
    source: 'weather.com.cn',
    stale: false,
    forecastAvailable: daily.length > 0,
  };
}

export async function fetchWeatherComSnapshot(
  location: WeatherLocationRecord,
  days = 7,
): Promise<WeatherSnapshot> {
  const cached = weatherComCache.get(location.weatherCode);
  if (cached && cached.expiresAt > Date.now()) {
    return {
      ...cached.snapshot,
      daily: cached.snapshot.daily.slice(0, Math.max(1, Math.min(7, days))),
    };
  }

  const url = `${WEATHER_COM_BASE_URL}/weather_index/${encodeURIComponent(location.weatherCode)}.html`;
  let response: Response;
  try {
    response = await fetch(url, {
      headers: {
        Accept: '*/*',
        Referer: WEATHER_COM_REFERER,
        'User-Agent':
          'Mozilla/5.0 (Linux; Android 10; Pixel 4) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36',
      },
    });
  } catch (error) {
    throw new NetworkFailureError('中国天气网请求失败', 'weather_com_network', error);
  }
  if (!response.ok) {
    throw new NetworkFailureError(
      `中国天气网返回 HTTP ${response.status}`,
      'weather_com_http',
    );
  }
  const text = await response.text();
  const snapshot = parseWeatherCom(text, location, days);
  if (!snapshot.forecastAvailable) {
    throw new UpstreamChangedError('中国天气网尚未返回有效预报', 'weather_com_stale');
  }
  weatherComCache.set(location.weatherCode, {
    snapshot,
    expiresAt: Date.now() + WEATHER_COM_CACHE_TTL_MS,
  });
  return snapshot;
}
