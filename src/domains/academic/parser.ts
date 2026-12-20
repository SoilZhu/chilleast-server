import { parse as parseHtml, type HTMLElement } from 'node-html-parser';
import { UpstreamChangedError } from '../../core/errors';

// ============================================================================
// Timetable (YDJWXT JSON)
// ============================================================================

export interface CourseModel {
  id: string;
  name: string;
  teacher: string;
  classroom: string;
  weeks: string;
  periods: string;
  dayOfWeek: number;
  startPeriod: number;
  endPeriod: number;
  isCustom: boolean;
}

export function extractFirstWeekMonday(json: Record<string, unknown>): string | null {
  try {
    const data = json.data;
    if (!Array.isArray(data) || data.length === 0) return null;
    const first = data[0] as Record<string, unknown> | undefined;
    const dateList = first?.date;
    if (!Array.isArray(dateList) || dateList.length === 0) return null;

    const mondayInfo =
      (dateList.find((d) => d && typeof d === 'object' && String((d as Record<string, unknown>).xqid) === '1') as
        | Record<string, unknown>
        | undefined) ?? (dateList[0] as Record<string, unknown>);

    const mxrq = mondayInfo?.mxrq != null ? String(mondayInfo.mxrq) : null;
    const zc = Number.parseInt(String(mondayInfo?.zc ?? ''), 10);
    if (!mxrq || Number.isNaN(zc)) return null;

    // Parse yyyy-MM-dd as local/UTC+8 midnight consistent with Dart DateTime.parse("yyyy-MM-dd")
    // Note: In fixtures expected-week.json has "2026-09-06T16:00:00.000Z" (UTC+8 midnight)
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(mxrq);
    if (!m) return null;
    const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) - 8 * 3600 * 1000;
    const mondayMs = ms - (zc - 1) * 7 * 24 * 3600 * 1000;
    return new Date(mondayMs).toISOString();
  } catch {
    return null;
  }
}

export function parseWeekJson(json: Record<string, unknown>): CourseModel[] {
  const courses: CourseModel[] = [];
  const data = json.data;
  if (!Array.isArray(data) || data.length === 0) return courses;
  const first = data[0] as Record<string, unknown> | undefined;
  const coursesList = first?.courses;
  if (!Array.isArray(coursesList)) return courses;

  for (const raw of coursesList) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const courseName = item.courseName != null ? String(item.courseName) : '';
    if (!courseName) continue;

    const teacher = item.teacherName != null ? String(item.teacherName) : '';
    const classroom = item.classroomName != null ? String(item.classroomName) : '';
    const dayOfWeek = Number.parseInt(String(item.weekDay ?? ''), 10) || 0;
    const classTime = item.classTime != null ? String(item.classTime) : '';

    let startPeriod = 0;
    let endPeriod = 0;
    let periods = '';

    if (classTime.length >= 3) {
      startPeriod = Number.parseInt(classTime.slice(1, 3), 10) || 0;
      endPeriod = Number.parseInt(classTime.slice(-2), 10) || startPeriod;
    }

    if (startPeriod === 0 || endPeriod === 0) {
      const weekNoteDetail = item.weekNoteDetail != null ? String(item.weekNoteDetail) : '';
      const parts = weekNoteDetail
        .split(',')
        .map((e) => e.trim())
        .filter(Boolean);
      if (parts.length > 0) {
        const firstPart = parts[0]!;
        const lastPart = parts[parts.length - 1]!;
        startPeriod = Number.parseInt(firstPart.length > 2 ? firstPart.slice(-2) : firstPart, 10) || 0;
        endPeriod = Number.parseInt(lastPart.length > 2 ? lastPart.slice(-2) : lastPart, 10) || startPeriod;
      }
    }

    const coursesNote = Number.parseInt(String(item.coursesNote ?? ''), 10) || 0;
    if (startPeriod > 0 && coursesNote > 0 && endPeriod < startPeriod + coursesNote - 1) {
      endPeriod = startPeriod + coursesNote - 1;
    }

    if (startPeriod > 0 && endPeriod > 0) {
      periods = `${String(startPeriod).padStart(2, '0')}-${String(endPeriod).padStart(2, '0')}`;
    }

    const weeksStr = item.classWeek != null ? String(item.classWeek) : '';
    const id =
      item.jx0408id != null ? String(item.jx0408id) : `${courseName}_${dayOfWeek}_${startPeriod}`;

    courses.push({
      id,
      name: courseName,
      teacher,
      classroom,
      weeks: weeksStr.includes('(周)') ? weeksStr : `${weeksStr}(周)`,
      periods,
      dayOfWeek: dayOfWeek === 0 ? 7 : dayOfWeek,
      startPeriod,
      endPeriod,
      isCustom: false,
    });
  }

  return courses;
}

export function mergeWeeks(allWeeksData: CourseModel[][]): CourseModel[] {
  const merged = new Map<string, CourseModel>();
  for (const weekCourses of allWeeksData) {
    for (const c of weekCourses) {
      const key = `${c.name}_${c.teacher}_${c.dayOfWeek}_${c.periods}_${c.classroom}`;
      if (!merged.has(key)) {
        merged.set(key, c);
      }
    }
  }
  return [...merged.values()];
}

// ============================================================================
// Scores & Semesters
// ============================================================================

export interface SemesterModel {
  id: string;
  name: string;
  isActive: boolean;
}

export interface ScoreModel {
  courseName: string;
  score: string;
  credit: string | null;
  examType: string;
  curriculumAttributes: string | null;
  courseNature: string | null;
  courseCode: string | null;
  id: string | null;
}

export function parseSemesterList(list: unknown[]): SemesterModel[] {
  return list
    .filter((raw): raw is Record<string, unknown> => Boolean(raw && typeof raw === 'object'))
    .map((map) => {
      const id = map.semesterId != null ? String(map.semesterId) : '';
      const name = map.semesterName != null ? String(map.semesterName) : id;
      const isActive = String(map.isdqxq ?? '') === '1';
      return { id, name, isActive };
    });
}

export function parseScoreList(rawList: unknown[]): ScoreModel[] {
  if (rawList.length === 0) return [];
  const first = rawList[0];
  if (!first || typeof first !== 'object') return [];
  const achievements = (first as Record<string, unknown>).achievement;
  if (!Array.isArray(achievements)) return [];

  return achievements
    .filter((raw): raw is Record<string, unknown> => Boolean(raw && typeof raw === 'object'))
    .map((map) => ({
      courseName: map.courseName != null ? String(map.courseName) : '未知课程',
      score: map.fraction != null ? String(map.fraction) : 'N/A',
      credit: map.credit != null ? String(map.credit) : null,
      examType: map.examinationNature != null ? String(map.examinationNature) : '正常考试',
      curriculumAttributes: map.curriculumAttributes != null ? String(map.curriculumAttributes) : null,
      courseNature: map.courseNature != null ? String(map.courseNature) : null,
      courseCode: map.kcbh != null ? String(map.kcbh) : null,
      id: map.cj0708id != null ? String(map.cj0708id) : null,
    }));
}

export function isYdjwxtAuthError(code?: string, msg?: string): boolean {
  if (code === '401' || code === '-1' || code === '0') return true;
  if (msg && (msg.includes('登录') || msg.includes('token') || msg.includes('Token') || msg.includes('失效'))) {
    return true;
  }
  return false;
}

// ============================================================================
// Classrooms
// ============================================================================

export interface ClassroomModel {
  classroomId: string;
  classroomnumber: string;
  classroomname: string;
  seatnumber: string;
  xqmc: string;
  teachingBuildingName: string;
  idletime: string;
  time: string;
  sfzy: string;
  JSMC: string;
  ZWS: string;
}

export function parseClassroomsJson(json: Record<string, unknown>): ClassroomModel[] {
  const data = json.data;
  if (!Array.isArray(data)) return [];
  const results: ClassroomModel[] = [];

  const toModel = (raw: Record<string, unknown>, buildingName = ''): ClassroomModel => {
    const name = String(raw.classroomname ?? raw.JSMC ?? '');
    const seats = String(raw.seatnumber ?? raw.ZWS ?? '');
    return {
      classroomId: String(raw.classroomId ?? ''),
      classroomnumber: String(raw.classroomnumber ?? ''),
      classroomname: name,
      seatnumber: seats,
      xqmc: String(raw.xqmc ?? ''),
      teachingBuildingName: String(raw.teachingBuildingName ?? buildingName),
      idletime: String(raw.idletime ?? ''),
      time: String(raw.time ?? ''),
      sfzy: String(raw.sfzy ?? ''),
      JSMC: name,
      ZWS: seats,
    };
  };

  for (const group of data) {
    if (!group || typeof group !== 'object') continue;
    const groupMap = group as Record<string, unknown>;
    const buildingName = String(groupMap.teachingBuildingName ?? '');
    if (Array.isArray(groupMap.classroomList)) {
      for (const room of groupMap.classroomList) {
        if (room && typeof room === 'object') {
          results.push(toModel(room as Record<string, unknown>, buildingName));
        }
      }
    } else if ('classroomname' in groupMap || 'JSMC' in groupMap) {
      results.push(toModel(groupMap));
    }
  }

  return results;
}

// ============================================================================
// Student Profile (YDJWXT /njwhd/student/my)
// ============================================================================

export interface StudentProfile {
  studentId: string;
  name: string;
  gender: string;
  dateBirth: string;
  className: string;
  majorName: string;
  academy: string;
  trainingLevel: string;
  inGrade: string;
}

export function parseStudentProfileData(rawData: unknown): StudentProfile {
  let item: Record<string, unknown> | null = null;
  if (Array.isArray(rawData)) {
    for (const entry of rawData) {
      if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
        item = entry as Record<string, unknown>;
        break;
      }
    }
  } else if (rawData && typeof rawData === 'object' && !Array.isArray(rawData)) {
    item = rawData as Record<string, unknown>;
  }

  if (!item || Object.keys(item).length === 0) {
    throw new UpstreamChangedError('移动教务个人信息返回为空');
  }

  const readField = (key: string): string => {
    const val = item![key];
    return val == null ? '' : String(val).trim();
  };

  const studentId = readField('studentID');
  const name = readField('name');
  if (!studentId && !name) {
    throw new UpstreamChangedError('移动教务个人信息缺少学号与姓名');
  }

  return {
    studentId,
    name,
    gender: readField('gender'),
    dateBirth: readField('dateBirth'),
    className: readField('className'),
    majorName: readField('majorName'),
    academy: readField('academy'),
    trainingLevel: readField('trainingLevel'),
    inGrade: readField('inGrade'),
  };
}

// ============================================================================
// Exams (Chaoxing HTML)
// ============================================================================

export interface ExamListItem {
  id: string;
  title: string;
  dataUrl: string;
  status: string;
  stopExam: string;
}

export interface ExamDetailInfo {
  startTime: string;
  endTime: string | null;
  allTimes: string[];
  rawTimeStrs: string[];
  studentName: string | null;
  studentId: string | null;
}

const EXAM_HOST_PREFIX = 'https://mooc1-api.chaoxing.com';

export function buildTaskExamUrl(rawData: string): string {
  let url = rawData.trim();
  if (!url.startsWith('http')) {
    url = url.startsWith('/') ? `${EXAM_HOST_PREFIX}${url}` : `${EXAM_HOST_PREFIX}/${url}`;
  }
  const [basePart = '', ...fragParts] = url.split('#');
  let base = basePart;
  const fragment = fragParts.length > 0 ? fragParts.join('#') : null;
  try {
    const u = new URL(base);
    if (!u.searchParams.has('ut')) {
      u.searchParams.set('ut', 's');
      base = u.toString();
    }
  } catch {
    // keep base
  }
  return fragment !== null ? `${base}#${fragment}` : base;
}

export function parseExamListHtml(html: string): ExamListItem[] {
  const doc = parseHtml(html);
  const listItems = doc.querySelectorAll('ul.ks_list li, .ks_list li, li[data*="task-exam"]');
  const items: ExamListItem[] = [];

  for (const li of listItems) {
    const rawData = (li.getAttribute('data') ?? '').trim();
    if (!rawData) continue;
    const dataUrl = buildTaskExamUrl(rawData);

    let title = (li.getAttribute('title') ?? '').trim();
    if (!title) title = li.querySelector('dt')?.text.trim() ?? '';
    if (!title) {
      const aria = li.querySelector('dl.ks_text')?.getAttribute('aria-label') ?? '';
      title = /考试名称[：:]\s*([^;]+)/.exec(aria)?.[1]?.trim() ?? '';
    }

    let status = li.querySelector('.ks_state')?.text.trim() ?? '';
    if (!status) {
      const aria = li.querySelector('dl.ks_text')?.getAttribute('aria-label') ?? '';
      status = /考试状态[：:]\s*([^;]+)/.exec(aria)?.[1]?.trim() ?? '';
    }

    const stopExam = (li.getAttribute('data-stopexam') ?? '0').trim();
    let id = '';
    try {
      const u = new URL(dataUrl);
      id = u.searchParams.get('taskrefId') ?? u.searchParams.get('examId') ?? '';
    } catch {
      // ignore
    }
    if (!id) id = dataUrl;

    items.push({ id, title, dataUrl, status, stopExam });
  }
  return items;
}

function parseCnDateTime(str: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(str.trim());
  if (!m) return null;
  const ms = Date.UTC(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    Number(m[4]),
    Number(m[5]),
    Number(m[6] ?? 0),
  ) - 8 * 3600 * 1000;
  return new Date(ms);
}

function parseFlexibleDateTime(str: string, referenceTime: Date): Date | null {
  const full = parseCnDateTime(str);
  if (full) return full;
  const m = /^(\d{2})-(\d{2})\s+(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(str.trim());
  if (!m) return null;
  const refUtc8 = new Date(referenceTime.getTime() + 8 * 3600 * 1000);
  const year = refUtc8.getUTCFullYear();
  const ms =
    Date.UTC(year, Number(m[1]) - 1, Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5] ?? 0)) -
    8 * 3600 * 1000;
  return new Date(ms);
}

export function parseExamDetailHtml(
  html: string,
  referenceTime: Date = new Date(),
): ExamDetailInfo | null {
  const doc = parseHtml(html);
  for (const el of doc.querySelectorAll('#dynamicNowTime, .dynamicNowTime, .paper_time')) {
    el.remove();
  }
  for (const el of doc.querySelectorAll('.maskDiv')) {
    const style = (el.getAttribute('style') ?? '').replace(/\s+/g, '');
    if (style.includes('display:none')) el.remove();
  }

  const wm = doc.querySelector('#watermark-wrapper, .watermark-wrapper');
  let targetContainer: HTMLElement | null = null;
  if (wm) {
    let sibling = wm.nextElementSibling;
    while (sibling) {
      const style = sibling.getAttribute('style') ?? '';
      if (style.replace(/\s+/g, '').includes('z-index:100') || style.includes('z-index')) {
        targetContainer = sibling;
        break;
      }
      sibling = sibling.nextElementSibling;
    }
    if (!targetContainer && wm.parentNode) {
      targetContainer =
        (wm.parentNode as HTMLElement).querySelector(
          'div[style*="z-index:100"], div[style*="z-index: 100"], div[style*="z-index"]',
        ) ?? null;
    }
  }
  targetContainer ??= doc.querySelector(
    'div[style*="z-index:100"], div[style*="z-index: 100"], .result_gray_div, .result_Main, div[style*="z-index:10"]',
  );

  const containerText = targetContainer?.text ?? '';
  const searchScope = containerText || doc.querySelector('body')?.text || doc.text;

  const startMatch = /(?:领取时间|开始时间)[：:]\s*(?:<[^>]+>\s*)*(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}(?::\d{2})?)/.exec(
    searchScope,
  );
  const endMatch = /(?:提交时间|结束时间|截止时间)[：:]\s*(?:<[^>]+>\s*)*(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}(?::\d{2})?)/.exec(
    searchScope,
  );

  let startTime: Date | null = null;
  let endTime: Date | null = null;
  const rawTimeStrs: string[] = [];
  const allTimes: Date[] = [];

  if (startMatch?.[1]) {
    const parsed = parseCnDateTime(startMatch[1]);
    if (parsed) {
      startTime = parsed;
      rawTimeStrs.push(startMatch[1]);
      allTimes.push(parsed);
    }
  }
  if (endMatch?.[1]) {
    const parsed = parseCnDateTime(endMatch[1]);
    if (parsed) {
      endTime = parsed;
      rawTimeStrs.push(endMatch[1]);
      allTimes.push(parsed);
    }
  }

  if (!startTime) {
    let candidateText: string | null = null;
    for (const tr of doc.querySelectorAll('table tr')) {
      const cells = tr.querySelectorAll('td, th');
      if (cells.length >= 2) {
        const label = cells[0]!.text.replace(/\s+/g, '').trim();
        if (label === '考试时间' || label.startsWith('考试时间：') || label.startsWith('考试时间:')) {
          candidateText = cells[1]!.text.trim();
          break;
        }
      }
    }
    const tokenPattern =
      '(?:\\d{4}-\\d{2}-\\d{2}\\s+\\d{2}:\\d{2}(?::\\d{2})?|\\d{2}-\\d{2}\\s+\\d{2}:\\d{2}(?::\\d{2})?)';
    const rangeMatch =
      (candidateText ? new RegExp(`(${tokenPattern})\\s*(?:至|-|~|到)\\s*(${tokenPattern})`).exec(candidateText) : null) ??
      new RegExp(`考试时间\\s*[：:]?\\s*(${tokenPattern})\\s*(?:至|-|~|到)\\s*(${tokenPattern})`).exec(searchScope);

    let startStr: string | undefined;
    let endStr: string | undefined;
    if (rangeMatch) {
      startStr = rangeMatch[1];
      endStr = rangeMatch[2];
    } else {
      const single =
        (candidateText ? new RegExp(`(${tokenPattern})`).exec(candidateText) : null) ??
        new RegExp(`考试时间\\s*[：:]?\\s*(${tokenPattern})`).exec(searchScope);
      startStr = single?.[1];
    }
    if (startStr) {
      const parsedStart = parseFlexibleDateTime(startStr, referenceTime);
      if (parsedStart) {
        startTime = parsedStart;
        rawTimeStrs.push(startStr);
        allTimes.push(parsedStart);
        if (endStr) {
          let parsedEnd = parseFlexibleDateTime(endStr, referenceTime);
          if (parsedEnd) {
            if (!/^\d{4}-/.test(endStr) && parsedEnd < parsedStart) {
              parsedEnd = new Date(
                Date.UTC(
                  parsedEnd.getUTCFullYear() + 1,
                  parsedEnd.getUTCMonth(),
                  parsedEnd.getUTCDate(),
                  parsedEnd.getUTCHours(),
                  parsedEnd.getUTCMinutes(),
                  parsedEnd.getUTCSeconds(),
                ),
              );
            }
            endTime = parsedEnd;
            rawTimeStrs.push(endStr);
            allTimes.push(parsedEnd);
          }
        }
      }
    }
  }

  if (!startTime && targetContainer) {
    const timeRegex = /\b\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}(?::\d{2})?\b/g;
    for (const m of targetContainer.text.matchAll(timeRegex)) {
      const parsed = parseCnDateTime(m[0]);
      if (parsed) {
        rawTimeStrs.push(m[0]);
        allTimes.push(parsed);
      }
    }
    if (allTimes.length > 0) {
      startTime = allTimes[0]!;
      endTime = allTimes[1] ?? null;
    }
  }

  if (!startTime) return null;

  const studentName = /姓名[：:]\s*([^\s<]+)/.exec(searchScope)?.[1]?.trim() ?? null;
  const studentId = /学号[：:]\s*([^\s<]+)/.exec(searchScope)?.[1]?.trim() ?? null;

  return {
    startTime: startTime.toISOString(),
    endTime: endTime ? endTime.toISOString() : null,
    allTimes: allTimes.map((d) => d.toISOString()),
    rawTimeStrs,
    studentName,
    studentId,
  };
}
