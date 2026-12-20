import { Hono } from 'hono';
import type { Env } from '../../env';
import { okJson } from '../../core/errors';
import { fetchCampusBusLiveGps } from './gateway';

export const campusBusRoutes = new Hono<{ Bindings: Env }>();

// Public campus shuttle GPS endpoint (no campus SSO session required, mirrors CampusBusGateway).
campusBusRoutes.get('/live', async (c) => {
  const snapshot = await fetchCampusBusLiveGps();
  return okJson(c, snapshot);
});

campusBusRoutes.post('/gps', async (c) => {
  const snapshot = await fetchCampusBusLiveGps();
  return okJson(c, snapshot);
});
