import { parse as parseHtml } from 'node-html-parser';
import { NetworkFailureError, UpstreamChangedError } from '../../core/errors';

// ============================================================================
// Homework (Chaoxing HTML)
// ============================================================================

export type HomeworkStatus = 0 | 1 | 2;

export interface HomeworkModel {
  id: string;
  courseName: string;
  title: string;
  endTime: string | null;
  status: HomeworkStatus;
  studentId: string;
  rawTimeStr: string;
  dataUrl: string;
}

export function transformHomeworkDataUrl(url: string): string {
  if (!url) return '';
  try {
    const u = new URL(url);
    const taskrefId = u.searchParams.get('taskrefId');
    const courseId = u.searchParams.get('courseId');
    const classId = u.searchParams.get('clazzId');
    if (taskrefId && courseId && classId) {
      return `https://mooc1-api.chaoxing.com/mooc-ans/work/phone/task-work?taskrefId=${taskrefId}&courseId=${courseId}&classId=${classId}&ut=s`;
    }
    return url;
  } catch {
    return url;
  }
}

export function parseRemainTime(str: string, now: Date = new Date()): Date | null {
  const clean = str.replace(/^剩余/, '');
  let totalMinutes = 0;
  const dayM = /(\d+)天/.exec(clean);
  const hourM = /(\d+)小时/.exec(clean);
  const minM = /(\d+)分钟/.exec(clean);
  if (dayM?.[1]) totalMinutes += Number.parseInt(dayM[1], 10) * 24 * 60;
  if (hourM?.[1]) totalMinutes += Number.parseInt(hourM[1], 10) * 60;
  if (minM?.[1]) totalMinutes += Number.parseInt(minM[1], 10);
  if (totalMinutes <= 0) return null;
  return new Date(now.getTime() + totalMinutes * 60 * 1000);
}

export function parseHomeworkListHtml(
  html: string,
  studentId: string,
  now: Date = new Date(),
): HomeworkModel[] {
  const doc = parseHtml(html);
  const items = doc.querySelectorAll('li[onclick^="goTask"]');
  const results: HomeworkModel[] = [];

  for (const li of items) {
    const dataUrl = li.getAttribute('data') ?? '';
    const imgPath = li.querySelector('.spanImg img')?.getAttribute('src') ?? '';
    const isGray = imgPath.includes('task-work-gray.png');

    const contentDiv = li.querySelector('div[role="option"]');
    if (!contentDiv) continue;

    const title = contentDiv.querySelector('p')?.text.trim() ?? '';
    const statusText =
      contentDiv.querySelector('span.status')?.text.trim() ??
      contentDiv.querySelectorAll('span').find((s) => !s.hasAttribute('class'))?.text.trim() ??
      '';

    let courseName = '';
    let remainTimeStr = '';
    for (const span of contentDiv.querySelectorAll('span')) {
      const text = span.text.trim();
      if (text.startsWith('《') && text.endsWith('》')) {
        courseName = text;
      } else if (text.includes('剩余') || text.includes('小时') || text.includes('分钟')) {
        remainTimeStr = text;
      }
    }

    const status: HomeworkStatus =
      statusText !== '未提交' ? 1 : !isGray ? 0 : 2;

    const endTime = remainTimeStr ? parseRemainTime(remainTimeStr, now) : null;
    results.push({
      id: dataUrl || `${courseName}|${title}`,
      courseName,
      title,
      endTime: endTime ? endTime.toISOString() : null,
      status,
      studentId,
      rawTimeStr: remainTimeStr,
      dataUrl: transformHomeworkDataUrl(dataUrl),
    });
  }

  return results;
}

// ============================================================================
// Notices (Chaoxing Notice JSON)
// ============================================================================

export interface NoticeItem {
  idCode: string;
  uuid: string;
  title: string;
  content: string;
  createrName: string;
  sendTime: string;
  isRead: boolean;
  hasRedDot: boolean;
  redDot: '0' | '1';
  countAll: number;
  countRead: number;
}

export interface NoticeResult {
  notices: NoticeItem[];
  lastValue?: string;
  nextLastValue?: string;
  hasMore: boolean;
}

function twoDigits(n: number): string {
  return String(n).padStart(2, '0');
}

export function parseNoticeListJson(data: Record<string, unknown>): NoticeResult {
  const notices = data.notices;
  if (!notices || typeof notices !== 'object' || Array.isArray(notices)) {
    const errorMsg = data.errorMsg != null ? String(data.errorMsg) : '';
    if (errorMsg) {
      throw new NetworkFailureError(`API 返回错误: ${errorMsg}`);
    }
    return { notices: [], hasMore: false };
  }

  const noticesMap = notices as Record<string, unknown>;
  const list = noticesMap.list;
  if (!Array.isArray(list) || list.length === 0) {
    return { notices: [], hasMore: false };
  }

  const nextLastValue = noticesMap.lastGetId != null ? String(noticesMap.lastGetId) : undefined;
  const items: NoticeItem[] = list
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => {
      const insertTime = Number(item.insertTime ?? 0) || 0;
      const dt = new Date((insertTime > 0 ? insertTime : Date.now()) + 8 * 3600 * 1000);
      const sendTime = `${dt.getUTCFullYear()}-${twoDigits(dt.getUTCMonth() + 1)}-${twoDigits(dt.getUTCDate())} ${twoDigits(dt.getUTCHours())}:${twoDigits(dt.getUTCMinutes())}`;
      const isReadVal = Number(item.isread ?? 0) || 0;
      const attachment = item.attachment != null ? String(item.attachment) : '';
      const attachTitle = /"title"\s*:\s*"([^"]+)"/.exec(attachment)?.[1];
      const title = attachTitle ?? String(item.title ?? '');

      return {
        idCode: String(item.idCode ?? ''),
        uuid: String(item.uuid ?? ''),
        title,
        content: String(item.content ?? ''),
        createrName: String(item.createrName ?? ''),
        sendTime,
        isRead: isReadVal === 1,
        hasRedDot: isReadVal === 0,
        redDot: isReadVal === 0 ? '0' : '1',
        countAll: Number(item.count_all ?? 0) || 0,
        countRead: Number(item.count_read ?? 0) || 0,
      };
    });

  return {
    notices: items,
    lastValue: nextLastValue,
    nextLastValue,
    hasMore: Boolean(nextLastValue && nextLastValue.length > 0),
  };
}

export function parseNoticeDetailJson(data: Record<string, unknown>): Record<string, unknown> {
  if (data.status !== true) {
    throw new NetworkFailureError('API 返回详情加载失败');
  }
  const msg = data.msg;
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
    throw new UpstreamChangedError('详情数据为空');
  }
  return msg as Record<string, unknown>;
}
