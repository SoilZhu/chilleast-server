import { Hono } from 'hono';
import type { Env } from '../../env';
import { BadRequestError, okJson } from '../../core/errors';
import { fetchWeatherSnapshot } from './cma';
import { defaultWeatherLocation, resolveWeatherLocation } from './locations';

export const weatherRoutes = new Hono<{ Bindings: Env }>();

weatherRoutes.get('/', async (c) => {
  const adcode = c.req.query('adcode')?.trim();
  const city = c.req.query('city')?.trim();
  const district = c.req.query('district')?.trim();
  const rawDays = Number.parseInt(c.req.query('days') ?? '3', 10) || 3;
  const days = Math.max(1, Math.min(7, rawDays));

  const location = adcode || city || district
    ? resolveWeatherLocation({ adcode, city, district })
    : defaultWeatherLocation;
  if (!location) {
    throw new BadRequestError('找不到对应的天气地区', 'weather_location_not_found');
  }

  const snapshot = await fetchWeatherSnapshot(location, days);
  c.header('Cache-Control', 'public, max-age=300');
  return okJson(c, snapshot);
});
