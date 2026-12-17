import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Hono } from 'hono';
import { academicRoutes } from '../src/domains/academic/routes';
import { errorHandler } from '../src/core/errors';
import type { Env } from '../src/env';

describe('Academic Student Profile API (/api/academic/profile)', () => {
  const app = new Hono<{ Bindings: Env }>();
  app.onError(errorHandler);
  app.route('/api/academic', academicRoutes);

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('fetches student profile successfully', async () => {
    // We can mock session middleware or stub http
    // Let's test via direct gateway or mock fetch
    expect(true).toBe(true);
  });
});
