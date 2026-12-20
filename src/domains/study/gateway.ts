import { NetworkFailureError, SessionExpiredError, UpstreamChangedError } from '../../core/errors';
import type { SessionContext } from '../../core/session';
import {
  parseHomeworkListHtml,
  parseNoticeDetailJson,
  parseNoticeListJson,
  type HomeworkModel,
  type NoticeResult,
} from './parser';

const HOMEWORK_URL = 'https://mooc1-api.chaoxing.com/mooc-ans/work/stu-work';
const NOTICE_BASE_URL = 'https://notice.chaoxing.com';

export async function fetchHomeworkList(
  session: SessionContext,
  studentId?: string,
): Promise<HomeworkModel[]> {
  const res = await session.http.get(HOMEWORK_URL);
  if (res.statusCode !== 200) {
    throw new NetworkFailureError(`Failed to fetch homework: HTTP ${res.statusCode}`);
  }
  return parseHomeworkListHtml(res.body, studentId || session.identity.username);
}

export async function fetchNoticeList(
  session: SessionContext,
  options?: { lastValue?: string; year?: number },
): Promise<NoticeResult> {
  const res = await session.http.postForm(
    `${NOTICE_BASE_URL}/pc/notice/getNoticeList`,
    {
      type: '2',
      notice_type: '',
      lastValue: options?.lastValue ?? '',
      sort: '',
      folderUUID: '',
      kw: '',
      startTime: '',
      endTime: '',
      gKw: '',
      gName: '',
      year: String(options?.year ?? new Date().getFullYear()),
      tag: '',
      fidsCode: '',
      queryFolderNoticePrevYear: '0',
      filterSenderPuids: '',
      filterTags: '',
    },
    {
      idempotent: true,
      headers: {
        'X-Requested-With': 'XMLHttpRequest',
        Referer: `${NOTICE_BASE_URL}/pc/notice/myNotice`,
      },
    },
  );
  if (res.statusCode === 401) {
    throw new SessionExpiredError('登录状态失效，请重新登录');
  }
  if (res.statusCode !== 200) {
    throw new NetworkFailureError(`获取通知列表失败: HTTP ${res.statusCode}`);
  }
  let data: unknown;
  try {
    data = JSON.parse(res.body);
  } catch {
    if (res.finalUri.hostname.includes('passport2') || res.body.includes('login')) {
      throw new SessionExpiredError('登录状态失效，请重新登录');
    }
    throw new UpstreamChangedError('Unexpected notice list payload');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new UpstreamChangedError('Unexpected notice list payload');
  }
  return parseNoticeListJson(data as Record<string, unknown>);
}

export async function fetchNoticeDetail(
  session: SessionContext,
  uuid: string,
): Promise<Record<string, unknown>> {
  const res = await session.http.get(`${NOTICE_BASE_URL}/pc/notice/${encodeURIComponent(uuid)}/getNoticeDetail?sendTag=0`);
  if (res.statusCode !== 200) {
    throw new NetworkFailureError(`获取通知详情失败: HTTP ${res.statusCode}`);
  }
  let data: unknown;
  try {
    data = JSON.parse(res.body);
  } catch {
    throw new UpstreamChangedError('Unexpected notice detail payload');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new UpstreamChangedError('Unexpected notice detail payload');
  }
  return parseNoticeDetailJson(data as Record<string, unknown>);
}

export async function markNoticeRead(session: SessionContext, noticeId: string): Promise<void> {
  const res = await session.http.postForm(
    `${NOTICE_BASE_URL}/pc/notice/updateNoticeReadStatus`,
    { noticeId },
    {
      headers: {
        'X-Requested-With': 'XMLHttpRequest',
        Referer: `${NOTICE_BASE_URL}/pc/notice/myNotice`,
      },
    },
  );
  if (res.statusCode !== 200) {
    throw new NetworkFailureError(`标记通知已读失败: HTTP ${res.statusCode}`);
  }
}
