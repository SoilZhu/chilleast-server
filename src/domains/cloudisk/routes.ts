import { Hono } from 'hono';
import type { Env } from '../../env';
import { bytesToBase64 } from '../../core/crypto';
import { BadRequestError, okJson } from '../../core/errors';
import { requireSession } from '../../core/middleware';
import {
  deleteCloudiskFile,
  downloadCloudiskFile,
  listCloudiskFiles,
  readLatestCloudBackup,
  uploadCloudiskFile,
  writeCloudBackup,
} from './gateway';

export const cloudiskRoutes = new Hono<{ Bindings: Env }>();
cloudiskRoutes.use('*', requireSession);

cloudiskRoutes.get('/files', async (c) => {
  const parentId = c.req.query('parentId') ?? '0';
  const page = Number.parseInt(c.req.query('page') ?? '1', 10) || 1;
  const size = Number.parseInt(c.req.query('size') ?? '60', 10) || 60;
  return okJson(c, await listCloudiskFiles(c.get('session'), { parentId, page, size }));
});

cloudiskRoutes.post('/upload', async (c) => {
  const body = await c.req.json<{
    folderId?: string;
    filename?: string;
    contentBase64?: string;
  }>();
  if (!body.filename || !body.contentBase64) {
    throw new BadRequestError('缺少 filename 或 contentBase64 参数', 'bad_request');
  }
  return okJson(
    c,
    await uploadCloudiskFile(c.get('session'), {
      folderId: body.folderId ?? '0',
      filename: body.filename,
      contentBase64: body.contentBase64,
    }),
  );
});

cloudiskRoutes.get('/download', async (c) => {
  const resid = c.req.query('resid')?.trim();
  const encryptedId = c.req.query('encryptedId')?.trim();
  if (!resid || !encryptedId) {
    throw new BadRequestError('缺少 resid 或 encryptedId 参数', 'bad_request');
  }
  const bytes = await downloadCloudiskFile(c.get('session'), {
    resid,
    encryptedId,
    puid: c.req.query('puid'),
    folderId: c.req.query('folderId'),
  });
  return okJson(c, { contentBase64: bytesToBase64(bytes) });
});

cloudiskRoutes.post('/delete', async (c) => {
  const body = await c.req.json<{ resid?: string; encryptedId?: string; puid?: string }>();
  if (!body.resid || !body.encryptedId) {
    throw new BadRequestError('缺少 resid 或 encryptedId 参数', 'bad_request');
  }
  return okJson(
    c,
    await deleteCloudiskFile(c.get('session'), {
      resid: body.resid,
      encryptedId: body.encryptedId,
      puid: body.puid,
    }),
  );
});

cloudiskRoutes.get('/backup', async (c) => okJson(c, await readLatestCloudBackup(c.get('session'))));

cloudiskRoutes.post('/backup', async (c) => {
  const body = await c.req.json<Record<string, unknown>>();
  return okJson(c, await writeCloudBackup(c.get('session'), body));
});
