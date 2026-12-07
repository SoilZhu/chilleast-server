import type { Context } from 'hono';
import type { Env } from '../env';
import { CampusCookieJar, type SerializedCookie } from './cookie-jar';
import { openAesGcm, sealAesGcm } from './crypto';
import { AuthError } from './errors';
import { CampusHttpClient } from './http';

export interface PortalIdentity {
  username: string;
  realName: string;
  userId?: string;
}

export interface SessionState {
  v: 1;
  identity: PortalIdentity;
  cookies: SerializedCookie[];
  ydjwxtToken?: {
    token: string;
    expiresAt: number;
  };
  cloudisk?: {
    puid: string;
    token: string;
    enc?: string;
    rootFolderId?: string;
  };
  finServ?: {
    openid?: string;
    idserial?: string;
  };
  issuedAt: number;
}

export class SessionContext {
  readonly cookieJar: CampusCookieJar;
  readonly http: CampusHttpClient;
  readonly state: SessionState;
  private stateDirty = false;

  constructor(state: SessionState) {
    this.state = state;
    this.cookieJar = CampusCookieJar.fromJSON(state.cookies);
    this.cookieJar.markClean();
    this.http = new CampusHttpClient({ cookieJar: this.cookieJar });
  }

  get identity(): PortalIdentity {
    return this.state.identity;
  }

  get isDirty(): boolean {
    return this.stateDirty || this.cookieJar.isDirty;
  }

  markStateDirty(): void {
    this.stateDirty = true;
  }

  toSerializableState(): SessionState {
    return {
      ...this.state,
      cookies: this.cookieJar.toJSON(),
    };
  }
}

export function getSessionSecret(env: Env): string {
  const key = env.SESSION_KEY?.trim() ?? '';
  if (key.length < 16) {
    throw new Error('SESSION_KEY is not configured or too short (minimum 16 chars)');
  }
  return key;
}

export function extractSessionToken(c: Context): string | null {
  const xClientSession = c.req.header('x-client-session')?.trim();
  if (xClientSession) return xClientSession;
  const auth = c.req.header('authorization')?.trim();
  if (auth && auth.toLowerCase().startsWith('bearer ')) {
    const token = auth.slice(7).trim();
    if (token) return token;
  }
  return null;
}

export async function loadSessionFromRequest(c: Context<{ Bindings: Env }>): Promise<SessionContext> {
  const token = extractSessionToken(c);
  if (!token) {
    throw new AuthError('请先登录', 'unauthorized');
  }
  const secret = getSessionSecret(c.env);
  const rawJson = await openAesGcm(token, secret);
  let parsed: SessionState;
  try {
    parsed = JSON.parse(rawJson) as SessionState;
  } catch (err) {
    throw new AuthError('会话数据已损坏，请重新登录', 'unauthorized', err);
  }
  if (!parsed || parsed.v !== 1 || !parsed.identity?.username || !Array.isArray(parsed.cookies)) {
    throw new AuthError('会话格式无效，请重新登录', 'unauthorized');
  }
  return new SessionContext(parsed);
}

export async function sealSessionContext(session: SessionContext, env: Env): Promise<string> {
  const secret = getSessionSecret(env);
  return sealAesGcm(JSON.stringify(session.toSerializableState()), secret);
}
