import { base64ToBytes, bytesToBase64 } from '../../core/crypto';
import { CampusEndpoints } from '../../core/endpoints';
import { NetworkFailureError, NotFoundError, SessionExpiredError, UpstreamChangedError } from '../../core/errors';
import type { SessionContext } from '../../core/session';
import {
  arbitrateBackupTracks,
  buildUniqueBackupFileName,
  normalizeBackupDocument,
  parseCloudiskListEntries,
  usableOfTrack,
  type CloudiskEntry,
} from './rules';

const PAN_BASE = 'https://pan-yz.cldisk.com';

export interface CloudiskSessionInfo {
  puid: string;
  token: string;
  rootFolderId?: string;
}

export async function ensureCloudiskSession(
  session: SessionContext,
  force = false,
): Promise<CloudiskSessionInfo> {
  if (!force && session.state.cloudisk?.puid && session.state.cloudisk?.token) {
    return session.state.cloudisk;
  }
  const res = await session.http.get(`${PAN_BASE}/pcuserpan/index`, {
    headers: { 'User-Agent': CampusEndpoints.defaultMobileUserAgent },
  });
  if (res.finalUri.hostname.includes('passport2')) {
    throw new SessionExpiredError('超星云盘登录已过期，请重新登录');
  }
  const puid =
    /puid\s*[:=]\s*["']?(\d+)["']?/.exec(res.body)?.[1] ??
    session.cookieJar.getCookieValue('UID', 'chaoxing.com') ??
    session.cookieJar.getCookieValue('_uid', 'chaoxing.com') ??
    '';
  const token =
    /_token\s*[:=]\s*["']([a-zA-Z0-9]+)["']/.exec(res.body)?.[1] ??
    /cx_p_token\s*[:=]\s*["']([a-zA-Z0-9]+)["']/.exec(res.body)?.[1] ??
    '';
  const rootFolderId =
    /rootFolderId\s*[:=]\s*["']?(\d+)["']?/.exec(res.body)?.[1] ?? '0';

  if (!puid || !token) {
    throw new SessionExpiredError('无法获取超星云盘凭证，请重新登录');
  }

  session.state.cloudisk = { puid, token, rootFolderId };
  session.markStateDirty();
  return session.state.cloudisk;
}

export async function listCloudiskFiles(
  session: SessionContext,
  params: { parentId: string; page?: number; size?: number },
): Promise<{ entries: CloudiskEntry[]; raw: Record<string, unknown> }> {
  const info = await ensureCloudiskSession(session);
  const u = new URL(`${PAN_BASE}/api/listres`);
  u.searchParams.set('puid', info.puid);
  u.searchParams.set('_token', info.token);
  u.searchParams.set('parentId', params.parentId || info.rootFolderId || '0');
  u.searchParams.set('page', String(params.page ?? 1));
  u.searchParams.set('size', String(params.size ?? 60));

  const res = await session.http.get(u.toString());
  if (res.statusCode !== 200) {
    throw new NetworkFailureError(`获取云盘文件列表失败: HTTP ${res.statusCode}`);
  }
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(res.body) as Record<string, unknown>;
  } catch {
    throw new UpstreamChangedError('云盘列表响应格式异常');
  }
  return { entries: parseCloudiskListEntries(json), raw: json };
}

export async function uploadCloudiskFile(
  session: SessionContext,
  params: { folderId: string; filename: string; contentBase64: string },
): Promise<Record<string, unknown>> {
  const info = await ensureCloudiskSession(session);
  const bytes = base64ToBytes(params.contentBase64);
  const form = new FormData();
  form.append('puid', info.puid);
  form.append('_token', info.token);
  form.append('fldid', params.folderId || info.rootFolderId || '0');
  form.append('file', new Blob([bytes.buffer as ArrayBuffer], { type: 'application/octet-stream' }), params.filename);

  const cookieHeader = session.cookieJar.cookieHeaderFor(new URL(`${PAN_BASE}/upload/uploadfile`));
  const res = await fetch(`${PAN_BASE}/upload/uploadfile`, {
    method: 'POST',
    headers: {
      ...(cookieHeader ? { Cookie: cookieHeader } : {}),
      'User-Agent': CampusEndpoints.defaultMobileUserAgent,
    },
    body: form,
    signal: AbortSignal.timeout(25_000),
  });
  if (!res.ok) {
    throw new NetworkFailureError(`云盘上传失败: HTTP ${res.status}`);
  }
  return (await res.json()) as Record<string, unknown>;
}

export async function downloadCloudiskFile(
  session: SessionContext,
  params: { resid: string; encryptedId: string; puid?: string; folderId?: string },
): Promise<Uint8Array> {
  const info = await ensureCloudiskSession(session);
  const u = new URL(`${PAN_BASE}/api/download`);
  u.searchParams.set('puid', params.puid || info.puid);
  u.searchParams.set('_token', info.token);
  u.searchParams.set('resid', params.resid);
  u.searchParams.set('encryptedId', params.encryptedId);
  if (params.folderId) u.searchParams.set('fldid', params.folderId);

  const res = await session.http.get(u.toString());
  if (res.statusCode !== 200) {
    throw new NetworkFailureError(`云盘下载失败: HTTP ${res.statusCode}`);
  }
  return res.rawBytes;
}

export async function deleteCloudiskFile(
  session: SessionContext,
  params: { resid: string; encryptedId: string; puid?: string },
): Promise<{ deleted: true }> {
  const info = await ensureCloudiskSession(session);
  const res = await session.http.postForm(`${PAN_BASE}/api/delres`, {
    puid: params.puid || info.puid,
    _token: info.token,
    resid: params.resid,
    encryptedId: params.encryptedId,
  });
  if (res.statusCode !== 200) {
    throw new NetworkFailureError(`云盘删除失败: HTTP ${res.statusCode}`);
  }
  return { deleted: true };
}

export async function readLatestCloudBackup(session: SessionContext): Promise<Record<string, unknown>> {
  const info = await ensureCloudiskSession(session);
  const rootId = info.rootFolderId || '0';
  const { entries } = await listCloudiskFiles(session, { parentId: rootId });
  const branch = arbitrateBackupTracks(entries);

  if (branch.kind === 'none') {
    throw new NotFoundError('未找到云备份文件', 'backup_not_found');
  }

  const downloadJson = async (entry: CloudiskEntry): Promise<Record<string, unknown>> => {
    const bytes = await downloadCloudiskFile(session, {
      resid: entry.id,
      encryptedId: entry.encryptedId,
      puid: String(entry.puid || info.puid),
      folderId: rootId,
    });
    return JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
  };

  if (branch.kind === 'modern') {
    return normalizeBackupDocument(await downloadJson(branch.entry));
  }
  if (branch.kind === 'legacy-only') {
    return normalizeBackupDocument(await downloadJson(branch.entry));
  }
  const [modernDoc, legacyDoc] = await Promise.all([
    downloadJson(branch.modernEntry),
    downloadJson(branch.legacyEntry),
  ]);
  return normalizeBackupDocument({
    ...modernDoc,
    ...legacyDoc,
    settings: {
      ...((modernDoc.settings as Record<string, unknown>) ?? {}),
      ...((legacyDoc.settings as Record<string, unknown>) ?? {}),
    },
    localData: {
      ...((modernDoc.localData as Record<string, unknown>) ?? {}),
      ...((legacyDoc.localData as Record<string, unknown>) ?? {}),
    },
  });
}

export async function writeCloudBackup(
  session: SessionContext,
  document: Record<string, unknown>,
): Promise<{ filename: string }> {
  const info = await ensureCloudiskSession(session);
  const rootId = info.rootFolderId || '0';
  const { entries } = await listCloudiskFiles(session, { parentId: rootId });
  const existingNames = new Set(entries.map((e) => e.name));
  const filename = buildUniqueBackupFileName('modern', new Date(), existingNames);

  const normalized = normalizeBackupDocument(document);
  const bytes = new TextEncoder().encode(JSON.stringify(normalized));
  await uploadCloudiskFile(session, {
    folderId: rootId,
    filename,
    contentBase64: bytesToBase64(bytes),
  });

  // Verify before pruning older files on same track (keep 3)
  const after = await listCloudiskFiles(session, { parentId: rootId });
  if (after.entries.some((e) => e.name === filename)) {
    const sameTrack = usableOfTrack(after.entries, 'modern');
    for (const old of sameTrack.slice(3)) {
      await deleteCloudiskFile(session, {
        resid: old.entry.id,
        encryptedId: old.entry.encryptedId,
        puid: String(old.entry.puid || info.puid),
      }).catch(() => {});
    }
  }

  return { filename };
}
