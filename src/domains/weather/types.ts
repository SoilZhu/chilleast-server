export type WeatherPrecision = 'district' | 'city';

export interface WeatherLocationRecord {
  adcode: string;
  province: string;
  city: string;
  district: string;
  stationId: string;
  stationName: string;
  weatherCode: string;
  precision: WeatherPrecision;
}

export interface WeatherCurrent {
  temperature: number | null;
  feelsLike: number | null;
  condition: string;
  conditionCode: number | null;
  humidity: number | null;
  windDirection: string;
  windScale: string;
  windSpeed: number | null;
  pressure: number | null;
  precipitation: number | null;
}

export interface WeatherDaily {
  date: string;
  high: number | null;
  low: number | null;
  dayText: string;
  nightText: string;
  dayCode: number | null;
  nightCode: number | null;
  dayWindDirection: string;
  dayWindScale: string;
  nightWindDirection: string;
  nightWindScale: string;
}

export interface WeatherAlarm {
  id: string;
  title: string;
  type: string;
  level: string;
  description: string;
  effective: string;
}

export interface WeatherSnapshot {
  location: WeatherLocationRecord;
  current: WeatherCurrent;
  daily: WeatherDaily[];
  alarms: WeatherAlarm[];
  updatedAt: string;
  source: string;
  stale: boolean;
  forecastAvailable: boolean;
}
