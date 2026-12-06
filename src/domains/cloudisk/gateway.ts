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
const SCHOOL_FID = '128516';
const UPLOAD_PAGE_URL = `${PAN_BASE}/pcuserpan/upload?bigFile=0&yunpanFidEnc=&barrierFree=false&isSuperstarfirefly=`;

export interface CloudiskSessionInfo {
  puid: string;
  token: string;
  enc: string;
  rootFolderId?: string;
}

function pickJsVar(html: string, name: string): string {
  const re = new RegExp(`(?:^|[;\\s])(?:(?:const|var|let)\\s+)?${name}\\s*=\\s*["']([^"'\\s+]+)["']`, 'gm');
  let last = '';
  for (const m of html.matchAll(re)) {
    if (m[1]) last = m[1];
  }
  return last;
}

export async function ensureCloudiskSession(
  session: SessionContext,
  force = false,
): Promise<CloudiskSessionInfo> {
  if (!force && session.state.cloudisk?.puid && session.state.cloudisk?.token && session.state.cloudisk?.enc) {
    return {
      puid: session.state.cloudisk.puid,
      token: session.state.cloudisk.token,
      enc: session.state.cloudisk.enc,
      rootFolderId: session.state.cloudisk.rootFolderId,
    };
  }
  const res = await session.http.get(`${PAN_BASE}/`, {
    headers: {
      'User-Agent': CampusEndpoints.defaultMobileUserAgent,
      Referer: `${PAN_BASE}/`,
    },
  });
  if (
    res.finalUri.hostname.includes('passport') ||
    (res.finalUri.hostname === 'sso.hunau.edu.cn' && res.finalUri.pathname.includes('login'))
  ) {
    throw new SessionExpiredError('超星云盘登录已过期，请重新登录');
  }
  const enc = pickJsVar(res.body, 'encstr');
  const rootFolderId = pickJsVar(res.body, 'rootdir') || '0';
  const puid =
    pickJsVar(res.body, 'currentPuid') ||
    session.cookieJar.getCookieValue('UID', 'chaoxing.com') ||
    session.cookieJar.getCookieValue('_uid', 'chaoxing.com') ||
    '';
  const token = pickJsVar(res.body, '_token');

  if (!puid || !token || !enc) {
    throw new SessionExpiredError('无法获取超星云盘凭证，请重新登录');
  }

  session.state.cloudisk = { puid, token, enc, rootFolderId };
  session.markStateDirty();
  return { puid, token, enc, rootFolderId };
}

export async function listCloudiskFiles(
  session: SessionContext,
  params: { parentId: string; page?: number; size?: number },
  isRetry = false,
): Promise<{ entries: CloudiskEntry[]; totalCount: number; raw: Record<string, unknown> }> {
  const info = await ensureCloudiskSession(session, isRetry);
  const u = new URL(`${PAN_BASE}/opt/listres`);
  u.searchParams.set('puid', info.puid);
  u.searchParams.set('shareid', '0');
  u.searchParams.set('parentId', params.parentId || info.rootFolderId || '0');
  u.searchParams.set('page', String(params.page ?? 1));
  u.searchParams.set('size', String(params.size ?? 60));
  u.searchParams.set('enc', info.enc);
  u.searchParams.set('filterType', '');
  u.searchParams.set('orderField', 'default');
  u.searchParams.set('orderType', 'desc');

  const res = await session.http.get(u.toString(), {
    headers: {
      Referer: `${PAN_BASE}/?_puid=${info.puid}`,
      'X-Requested-With': 'XMLHttpRequest',
    },
  });
  if ((res.statusCode === 401 || res.statusCode === 403) && !isRetry) {
    return listCloudiskFiles(session, params, true);
  }
  if (res.statusCode === 401 || res.statusCode === 403) {
    throw new SessionExpiredError('超星云盘登录已过期，请重新登录');
  }
  if (res.statusCode !== 200) {
    throw new NetworkFailureError(`获取云盘文件列表失败: HTTP ${res.statusCode}`);
  }
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(res.body) as Record<string, unknown>;
  } catch {
    throw new UpstreamChangedError('云盘列表响应格式异常');
  }
  const entries = parseCloudiskListEntries(json);
  const totalCount = typeof json.totalCount === 'number' ? json.totalCount : entries.length;
  return { entries, totalCount, raw: json };
}

export async function uploadCloudiskFile(
  session: SessionContext,
  params: { folderId: string; filename: string; contentBase64: string },
  isRetry = false,
): Promise<Record<string, unknown>> {
  const info = await ensureCloudiskSession(session, isRetry);
  const genUrl = new URL(`${PAN_BASE}/pcuserpanUpload/generateUploadUrl`);
  genUrl.searchParams.set('puid', info.puid);
  genUrl.searchParams.set('folderUpload', 'false');
  genUrl.searchParams.set('fldid', params.folderId || info.rootFolderId || '0');
  genUrl.searchParams.set('_token', info.token);
  genUrl.searchParams.set('fid', SCHOOL_FID);

  const genRes = await session.http.get(genUrl.toString(), {
    headers: {
      Referer: UPLOAD_PAGE_URL,
      'X-Requested-With': 'XMLHttpRequest',
    },
  });
  if ((genRes.statusCode === 401 || genRes.statusCode === 403) && !isRetry) {
    return uploadCloudiskFile(session, params, true);
  }
  if (genRes.statusCode !== 200) {
    throw new NetworkFailureError(`获取云盘上传地址失败: HTTP ${genRes.statusCode}`);
  }
  let genJson: Record<string, unknown>;
  try {
    genJson = JSON.parse(genRes.body) as Record<string, unknown>;
  } catch {
    throw new UpstreamChangedError('获取云盘上传地址响应格式异常');
  }
  const rawUploadUrl = String(genJson.uploadUrl ?? '');
  if (!rawUploadUrl) {
    throw new UpstreamChangedError('获取云盘上传地址失败');
  }
  const uploadUrl = rawUploadUrl.startsWith('http') ? rawUploadUrl : `${PAN_BASE}${rawUploadUrl}`;

  const bytes = base64ToBytes(params.contentBase64);
  const form = new FormData();
  form.append('file', new Blob([bytes.buffer as ArrayBuffer], { type: 'application/octet-stream' }), params.filename);

  const cookieHeader = session.cookieJar.cookieHeaderFor(new URL(uploadUrl));
  const res = await fetch(uploadUrl, {
    method: 'POST',
    headers: {
      ...(cookieHeader ? { Cookie: cookieHeader } : {}),
      Origin: PAN_BASE,
      Referer: UPLOAD_PAGE_URL,
      'User-Agent': CampusEndpoints.defaultMobileUserAgent,
    },
    body: form,
    signal: AbortSignal.timeout(25_000),
  });
  if (!res.ok) {
    throw new NetworkFailureError(`云盘上传失败: HTTP ${res.status}`);
  }
  const upJson = (await res.json()) as Record<string, unknown>;
  if (upJson.result !== true || !upJson.data || typeof upJson.data !== 'object') {
    throw new UpstreamChangedError(`云盘上传失败: ${String(upJson.msg ?? '未知错误')}`);
  }
  return upJson.data as Record<string, unknown>;
}

export async function downloadCloudiskFile(
  session: SessionContext,
  params: { resid: string; encryptedId: string; puid?: string; folderId?: string },
  isRetry = false,
): Promise<Uint8Array> {
  const info = await ensureCloudiskSession(session, isRetry);
  const u = new URL(`${PAN_BASE}/download/downloadFileV2`);
  u.searchParams.set('fleid', params.resid);
  u.searchParams.set('puid', params.puid || info.puid);
  u.searchParams.set('currentFolderId', params.folderId || info.rootFolderId || '0');
  u.searchParams.set('p_auth_token', '');
  u.searchParams.set('encryptedId', params.encryptedId);
  u.searchParams.set('auditRecordIdEnc', '');

  const res = await session.http.get(u.toString(), {
    followRedirects: false,
    headers: {
      Referer: `${PAN_BASE}/?_puid=${info.puid}`,
    },
  });
  if ((res.statusCode === 401 || res.statusCode === 403) && !isRetry) {
    return downloadCloudiskFile(session, params, true);
  }
  const loc = res.headers.get('location');
  if (res.statusCode !== 302 || !loc) {
    throw new NetworkFailureError(`获取云盘下载地址失败: HTTP ${res.statusCode}`);
  }
  const fileUrl = new URL(loc, `${PAN_BASE}/`).toString();
  const fileRes = await session.http.get(fileUrl, {
    headers: { Referer: `${PAN_BASE}/?_puid=${info.puid}` },
  });
  if (fileRes.statusCode !== 200) {
    throw new NetworkFailureError(`云盘下载失败: HTTP ${fileRes.statusCode}`);
  }
  return fileRes.rawBytes;
}

export async function deleteCloudiskFile(
  session: SessionContext,
  params: { resid: string; encryptedId: string; puid?: string },
  isRetry = false,
): Promise<{ deleted: true }> {
  const info = await ensureCloudiskSession(session, isRetry);
  const res = await session.http.postForm(
    `${PAN_BASE}/opt/delres`,
    {
      resids: params.resid,
      resourcetype: '0',
      puids: params.puid || info.puid,
      encryptedids: params.encryptedId,
    },
    {
      headers: {
        Origin: PAN_BASE,
        Referer: `${PAN_BASE}/?_puid=${info.puid}`,
        'X-Requested-With': 'XMLHttpRequest',
      },
    },
  );
  if ((res.statusCode === 401 || res.statusCode === 403) && !isRetry) {
    return deleteCloudiskFile(session, params, true);
  }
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
