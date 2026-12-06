import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';

export class CampusError extends Error {
  readonly status: ContentfulStatusCode;
  readonly code: string;

  constructor(
    message: string,
    status: ContentfulStatusCode = 500,
    code = 'internal_error',
    cause?: unknown,
  ) {
    super(message, cause !== undefined ? { cause } : undefined);
    this.name = new.target.name;
    this.status = status;
    this.code = code;
  }
}

export class BadRequestError extends CampusError {
  constructor(message = 'Bad request', code = 'bad_request') {
    super(message, 400, code);
  }
}

export class AuthError extends CampusError {
  constructor(message = 'Authentication failed', code = 'unauthorized', cause?: unknown) {
    super(message, 401, code, cause);
  }
}

export class SessionExpiredError extends CampusError {
  constructor(message = 'Session expired', code = 'unauthorized', cause?: unknown) {
    super(message, 401, code, cause);
  }
}

export class AuthorizationError extends CampusError {
  constructor(message = 'Unauthorized', code = 'unauthorized', cause?: unknown) {
    super(message, 401, code, cause);
  }
}

export class NotFoundError extends CampusError {
  constructor(message = 'Not found', code = 'not_found') {
    super(message, 404, code);
  }
}

export class PayloadTooLargeError extends CampusError {
  constructor(message = 'Payload too large', code = 'payload_too_large') {
    super(message, 413, code);
  }
}

export class UpstreamChangedError extends CampusError {
  constructor(message = 'Upstream response format changed', code = 'upstream_changed', cause?: unknown) {
    super(message, 502, code, cause);
  }
}

export class NetworkFailureError extends CampusError {
  constructor(message = 'Network request failed', code = 'network_failure', cause?: unknown) {
    super(message, 502, code, cause);
  }
}

export function okJson<T>(
  c: Context,
  data: T,
  extra?: Record<string, unknown>,
  status: ContentfulStatusCode = 200,
): Response {
  return c.json(
    {
      ok: true,
      ...extra,
      data,
    },
    status,
  );
}

export function errorJson(
  c: Context,
  status: ContentfulStatusCode,
  code: string,
  message: string,
): Response {
  return c.json(
    {
      ok: false,
      error: {
        code,
        message,
      },
    },
    status,
  );
}
