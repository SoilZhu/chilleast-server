import rawLocations from './locations.json';
import type { WeatherLocationRecord } from './types';

interface RawLocations {
  version: number;
  generatedAt: string;
  locations: WeatherLocationRecord[];
}

const locations = (rawLocations as RawLocations).locations;
const byAdcode = new Map(locations.map((location) => [location.adcode, location]));

export const defaultWeatherLocation =
  byAdcode.get('430102') ?? locations[0]!;

function normalize(value: string): string {
  return value.trim().replace(/[省市区县]/g, '');
}

function cityMatches(location: WeatherLocationRecord, city: string): boolean {
  const wanted = normalize(city);
  if (!wanted) return true;
  const actual = normalize(location.city);
  return actual === wanted || actual.includes(wanted) || wanted.includes(actual);
}

function districtMatches(
  location: WeatherLocationRecord,
  district: string,
): boolean {
  const wanted = normalize(district);
  if (!wanted) return true;
  const actual = normalize(location.district);
  return actual === wanted || actual.includes(wanted) || wanted.includes(actual);
}

export function resolveWeatherLocation(
  input: { adcode?: string; city?: string; district?: string },
): WeatherLocationRecord | null {
  const adcode = input.adcode?.trim();
  if (adcode) return byAdcode.get(adcode) ?? null;

  if (input.city || input.district) {
    const city = input.city?.trim() ?? '';
    const district = input.district?.trim() ?? '';
    const matches = locations.filter(
      (location) =>
        cityMatches(location, city) && districtMatches(location, district),
    );
    if (matches.length === 0) return null;

    // 只传城市时优先选一个具体区县，避免选到 stationId 为市辖区的旧数据源。
    const preferred = matches.find(
      (location) => location.district !== '市辖区' && location.district !== '无',
    );
    return preferred ?? matches[0]!;
  }

  return null;
}

/** 同一城市内的其他 CMA 站点，用于主站没有新鲜预报时的兜底。 */
export function alternateWeatherLocations(
  location: WeatherLocationRecord,
): WeatherLocationRecord[] {
  const seen = new Set<string>([location.stationId]);
  return locations.filter((candidate) => {
    if (candidate.province !== location.province) return false;
    if (candidate.city !== location.city) return false;
    if (candidate.district === '市辖区' || candidate.district === '无') {
      return false;
    }
    if (seen.has(candidate.stationId)) return false;
    seen.add(candidate.stationId);
    return true;
  });
}

export function allWeatherLocations(): WeatherLocationRecord[] {
  return locations;
}
