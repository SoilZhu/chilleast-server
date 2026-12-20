import { type HTMLElement, parse as parseHtml } from 'node-html-parser';

export const DEFAULT_JWXT_KBJCMS_ID = '1B04E60AADF84BBFAFD6E86FCB406E51';

export type JwxtMatrixQueryType = 'class' | 'teacher' | 'classroom' | 'course';

export const JWXT_MATRIX_PAGE_PATHS: Record<JwxtMatrixQueryType, string> = {
  class: '/kbcx/kbxx_xzb',
  teacher: '/kbcx/kbxx_teacher',
  classroom: '/kbcx/kbxx_classroom',
  course: '/kbcx/kbxx_kc',
};

export interface JwxtOption {
  value: string;
  label: string;
}

export interface JwxtQueryOptions {
  semesters: JwxtOption[];
  defaultSemester: string;
  sectionModes: JwxtOption[];
  departments: JwxtOption[];
  grades: JwxtOption[];
  teacherTitles: JwxtOption[];
  campuses: JwxtOption[];
  offeringDepartments: JwxtOption[];
  courseAttributes: JwxtOption[];
  weeks: JwxtOption[];
  weekdays: JwxtOption[];
}

export interface JwxtTimetableCellEntry {
  rowLabel: string;
  dayOfWeek: number;
  sectionSlot: string;
  courseName: string;
  courseCode: string;
  teacher: string;
  classesText: string;
  weeksText: string;
  classroom: string;
  rawText: string;
}

export interface JwxtScheduleAdjustment {
  courseCode: string;
  courseName: string;
  teacher: string;
  classes: string;
  department: string;
  adjustmentType: string;
  originalWeeks: string;
  originalTime: string;
  originalLocation: string;
  adjustedWeeks: string;
  newWeeks: string;
  newTime: string;
  newLocation: string;
  method: string;
  status: string;
}

export interface JwxtTrainingPlanCourse {
  semester: string;
  courseCode: string;
  courseName: string;
  department: string;
  credits: string;
  totalHours: string;
  assessmentMethod: string;
  courseNature: string;
  courseAttribute: string;
  isExam: string;
  examScore: string;
}

export interface JwxtTrainingProgramCourse {
  courseCode: string;
  courseName: string;
  completionStatus: string;
  courseNature: string;
  courseAttribute: string;
  credits: string;
  lectureHours: string;
  practiceHours: string;
  onlineHours: string;
  labHours: string;
  totalHours: string;
  semester: string;
}

export interface JwxtTrainingProgramGroup {
  title: string;
  courses: JwxtTrainingProgramCourse[];
  summaryCredits: string;
  summaryTotalHours: string;
}

export interface JwxtTrainingProgram {
  sections: string[];
  curriculumRows: string[][];
  objectives: string[];
  groups: JwxtTrainingProgramGroup[];
}

export interface JwxtGradeQueryOptions {
  semesters: JwxtOption[];
  defaultSemester: string;
  courseNatures: JwxtOption[];
  displayModes: JwxtOption[];
}

export interface JwxtGradeFilter {
  semester?: string;
  courseNature?: string;
  courseName?: string;
  displayMode?: string;
  showMakeupRetake?: boolean;
}

export interface JwxtGradeSummary {
  courseCount: string;
  totalCredits: string;
  averageGpa: string;
  averageScore: string;
}

export interface JwxtGradeItem {
  index: string;
  semester: string;
  courseCode: string;
  courseName: string;
  score: string;
  dailyScore: string;
  finalScore: string;
  scoreFlag: string;
  credits: string;
  totalHours: string;
  gpa: string;
  makeupSemester: string;
  assessmentMethod: string;
  examNature: string;
  courseAttribute: string;
  courseNature: string;
}

export interface JwxtGradeResult {
  conditionText: string;
  summary: JwxtGradeSummary | null;
  items: JwxtGradeItem[];
}

const DIVIDER_PATTERN = /-{5,}/;

function cleanText(raw: string): string {
  return raw.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
}

function splitBlocks(innerHtml: string): string[] {
  if (!innerHtml.trim()) return [];
  return innerHtml
    .split(DIVIDER_PATTERN)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function extractLines(htmlFragment: string): string[] {
  const withNewlines = htmlFragment.replace(/<br\s*\/?>/gi, '\n');
  const text = parseHtml(withNewlines).text ?? '';
  return text
    .split('\n')
    .map(cleanText)
    .filter((line) => line.length > 0);
}

function countSlotColumns(sectionCells: HTMLElement[]): number {
  let count = 0;
  for (let i = 1; i < sectionCells.length; i++) {
    const text = cleanText(sectionCells[i]!.text);
    if (text === '备注') break;
    count++;
  }
  return count;
}

function parseUnscheduledTable(doc: HTMLElement): JwxtTimetableCellEntry[] {
  const entries: JwxtTimetableCellEntry[] = [];
  const unscheduledTable = doc.querySelector('table#dataTables');
  if (!unscheduledTable) return entries;
  for (const row of unscheduledTable.querySelectorAll('tr')) {
    if (row.querySelectorAll('td').length === 0) continue;
    const cols = row.querySelectorAll('th, td');
    if (cols.length < 9) continue;
    const courseName = cleanText(cols[3]!.text);
    if (!courseName) continue;
    const nature = cleanText(cols[7]!.text);
    const attr = cleanText(cols[8]!.text);
    const tagParts: string[] = [];
    if (nature) tagParts.push(nature);
    if (attr && attr !== nature) tagParts.push(attr);
    entries.push({
      rowLabel: '无课表课程',
      dayOfWeek: 0,
      sectionSlot: '无课表',
      courseCode: cleanText(cols[2]!.text),
      courseName,
      teacher: cleanText(cols[4]!.text),
      classesText: cleanText(cols[1]!.text),
      weeksText: tagParts.join(' · '),
      classroom: '',
      rawText: cols.map((c) => cleanText(c.text)).join(' | '),
    });
  }
  return entries;
}

function parseMatrixLines(lines: string[]): {
  courseCode: string;
  courseName: string;
  classesText: string;
  teacher: string;
  weeksText: string;
  classroom: string;
} {
  if (lines.length === 1) {
    return {
      courseCode: '',
      courseName: lines[0]!,
      classesText: '',
      teacher: '',
      weeksText: '',
      classroom: '',
    };
  }

  let idx = 0;
  let courseCode = '';
  if (/^[A-Za-z0-9_-]{6,}$/.test(lines[0]!) && lines.length > 1) {
    courseCode = lines[0]!;
    idx = 1;
  }
  const courseName = idx < lines.length ? lines[idx++]! : '';
  let classesText = '';
  let teacher = '';
  let weeksText = '';
  let classroom = '';

  for (let i = idx; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.includes('周)') || line.includes('周）') || line.startsWith('(')) {
      const parenIdx = line.indexOf('(');
      if (parenIdx > 0) {
        teacher = line.slice(0, parenIdx).trim();
        weeksText = line.slice(parenIdx).trim();
      } else {
        weeksText = line;
      }
    } else if (!classesText && (line.includes('班') || line.includes('级'))) {
      classesText = line;
    } else if (!classroom && weeksText) {
      classroom = line;
    } else if (!teacher) {
      teacher = line;
    } else if (!classroom) {
      classroom = line;
    }
  }

  return { courseCode, courseName, classesText, teacher, weeksText, classroom };
}

function readSelect(
  doc: HTMLElement,
  idsOrNames: readonly string[],
): { options: JwxtOption[]; selectedValue: string } {
  let select: HTMLElement | null = null;
  for (const key of idsOrNames) {
    select = doc.querySelector(`select#${key}`) ?? doc.querySelector(`select[name="${key}"]`);
    if (select) break;
  }
  if (!select) return { options: [], selectedValue: '' };

  const options: JwxtOption[] = [];
  let selectedValue = '';
  for (const opt of select.querySelectorAll('option')) {
    const value = (opt.getAttribute('value') ?? '').trim();
    const label = cleanText(opt.text);
    if (opt.hasAttribute('selected') && value) {
      selectedValue = value;
    }
    options.push({ value, label });
  }
  if (!selectedValue && options.length > 0) {
    for (const opt of options) {
      if (opt.value) {
        selectedValue = opt.value;
        break;
      }
    }
  }
  return { options, selectedValue };
}

export function parseJwxtPersonalTimetable(html: string): JwxtTimetableCellEntry[] {
  const doc = parseHtml(html);
  const table = doc.querySelector('table#timetable');
  if (!table) return [];

  const rows = table.querySelectorAll('tr');
  if (rows.length < 2) return [];

  const entries: JwxtTimetableCellEntry[] = [];
  for (let r = 1; r < rows.length; r++) {
    const cells = rows[r]!.querySelectorAll('th, td');
    if (cells.length < 2) continue;
    const sectionLabel = cleanText(cells[0]!.text);
    if (!sectionLabel || sectionLabel.includes('备注')) continue;

    for (let day = 1; day <= 7 && day < cells.length; day++) {
      const contentDiv = cells[day]!.querySelector('div.kbcontent') ?? cells[day]!;
      const blocks = splitBlocks(contentDiv.innerHTML);
      for (const blockHtml of blocks) {
        const blockDoc = parseHtml(blockHtml);
        const lines = extractLines(blockHtml);
        if (lines.length === 0) continue;

        let teacher = '';
        let weeksText = '';
        let classroom = '';
        for (const font of blockDoc.querySelectorAll('font')) {
          const title = (font.getAttribute('title') ?? '').trim();
          const text = cleanText(font.text);
          if (!text) continue;
          if (title.includes('教师')) {
            teacher = text;
          } else if (title.includes('周次')) {
            weeksText = text;
          } else if (title.includes('教室') || title.includes('地点')) {
            classroom = text;
          } else if (!classroom) {
            classroom = text;
          }
        }

        entries.push({
          rowLabel: sectionLabel,
          dayOfWeek: day,
          sectionSlot: sectionLabel,
          courseCode: '',
          courseName: lines[0]!,
          teacher,
          classesText: '',
          weeksText,
          classroom,
          rawText: lines.join('\n'),
        });
      }
    }
  }

  entries.push(...parseUnscheduledTable(doc));
  return entries;
}

export function parseJwxtMatrixTimetable(html: string): JwxtTimetableCellEntry[] {
  const doc = parseHtml(html);
  const table = doc.querySelector('table#timetable');
  if (!table) return [];

  const rows = table.querySelectorAll('tr');
  if (rows.length < 3) return [];

  const sectionCells = rows[1]!.querySelectorAll('th, td');
  if (sectionCells.length < 8) return [];

  const totalSlotCols = countSlotColumns(sectionCells);
  if (totalSlotCols <= 0) return [];
  const sectionsPerDay = Math.max(1, Math.min(20, Math.floor(totalSlotCols / 7)));
  const sectionSlots: string[] = [];
  for (let i = 1; i <= totalSlotCols; i++) {
    sectionSlots.push(cleanText(sectionCells[i]!.text));
  }

  const entries: JwxtTimetableCellEntry[] = [];
  for (let r = 2; r < rows.length; r++) {
    const cells = rows[r]!.querySelectorAll('th, td');
    if (cells.length < 2) continue;
    const rowLabel = cleanText(cells[0]!.text);
    if (!rowLabel) continue;

    const limit = Math.min(cells.length - 1, totalSlotCols);
    for (let idx = 0; idx < limit; idx++) {
      const cell = cells[idx + 1]!;
      const content = cell.querySelector('div.kbcontent1') ?? cell;
      if (!cleanText(content.text)) continue;

      const dayOfWeek = Math.max(1, Math.min(7, Math.floor(idx / sectionsPerDay) + 1));
      const sectionSlot = sectionSlots[idx]!;
      const blocks = splitBlocks(content.innerHTML);
      for (const blockHtml of blocks) {
        const lines = extractLines(blockHtml);
        if (lines.length === 0) continue;
        const parsed = parseMatrixLines(lines);
        entries.push({
          rowLabel,
          dayOfWeek,
          sectionSlot,
          courseCode: parsed.courseCode,
          courseName: parsed.courseName,
          classesText: parsed.classesText,
          teacher: parsed.teacher,
          weeksText: parsed.weeksText,
          classroom: parsed.classroom,
          rawText: lines.join('\n'),
        });
      }
    }
  }

  entries.push(...parseUnscheduledTable(doc));
  return entries;
}

export function parseJwxtScheduleAdjustments(html: string): JwxtScheduleAdjustment[] {
  const doc = parseHtml(html);
  const table = doc.querySelector('table.layui-table') ?? doc.querySelector('table');
  if (!table) return [];

  const rows = table.querySelectorAll('tr');
  if (rows.length < 2) return [];

  const results: JwxtScheduleAdjustment[] = [];
  for (let i = 1; i < rows.length; i++) {
    const cols = rows[i]!.querySelectorAll('td, th');
    if (cols.length < 16) continue;
    const courseName = cleanText(cols[2]!.text);
    if (!courseName) continue;

    results.push({
      courseCode: cleanText(cols[1]!.text),
      courseName,
      teacher: cleanText(cols[3]!.text),
      classes: cleanText(cols[4]!.text),
      department: cleanText(cols[5]!.text),
      adjustmentType: cleanText(cols[6]!.text),
      originalWeeks: cleanText(cols[7]!.text),
      originalTime: cleanText(cols[8]!.text),
      originalLocation: cleanText(cols[9]!.text),
      adjustedWeeks: cleanText(cols[10]!.text),
      newWeeks: cleanText(cols[11]!.text),
      newTime: cleanText(cols[12]!.text),
      newLocation: cleanText(cols[13]!.text),
      method: cleanText(cols[14]!.text),
      status: cleanText(cols[15]!.text),
    });
  }
  return results;
}

export function parseJwxtTrainingPlanExecution(html: string): JwxtTrainingPlanCourse[] {
  const doc = parseHtml(html);
  const table = doc.querySelector('table#dataList') ?? doc.querySelector('table.layui-table');
  if (!table) return [];

  const rows = table.querySelectorAll('tr');
  if (rows.length < 2) return [];

  const results: JwxtTrainingPlanCourse[] = [];
  for (let i = 1; i < rows.length; i++) {
    const cols = rows[i]!.querySelectorAll('td, th');
    if (cols.length < 12) continue;
    const courseName = cleanText(cols[3]!.text);
    if (!courseName) continue;

    results.push({
      semester: cleanText(cols[1]!.text),
      courseCode: cleanText(cols[2]!.text),
      courseName,
      department: cleanText(cols[4]!.text),
      credits: cleanText(cols[5]!.text),
      totalHours: cleanText(cols[6]!.text),
      assessmentMethod: cleanText(cols[7]!.text),
      courseNature: cleanText(cols[8]!.text),
      courseAttribute: cleanText(cols[9]!.text),
      isExam: cleanText(cols[10]!.text),
      examScore: cleanText(cols[11]!.text),
    });
  }
  return results;
}

function parseProgramCourse(cells: string[], offset: number): JwxtTrainingProgramCourse {
  const at = (i: number) => (offset + i < cells.length ? cells[offset + i]! : '');
  return {
    courseCode: at(0),
    courseName: at(1),
    completionStatus: at(2),
    courseNature: at(3),
    courseAttribute: at(4),
    credits: at(5),
    lectureHours: at(6),
    practiceHours: at(7),
    onlineHours: at(8),
    labHours: at(9),
    totalHours: at(10),
    semester: at(11),
  };
}

export function parseJwxtTrainingProgram(html: string): JwxtTrainingProgram {
  const doc = parseHtml(html);
  const sections: string[] = [];
  const objectives: string[] = [];
  const dataTable = doc.querySelector('table#dataList');
  if (dataTable) {
    for (const row of dataTable.querySelectorAll('tr')) {
      if (row.querySelector('table#mxh') || row.parentNode?.parentNode?.getAttribute?.('id') === 'mxh') {
        continue;
      }
      const text = cleanText(row.text);
      if (text) {
        sections.push(text);
        if (!text.includes('课程设置总表')) {
          objectives.push(text);
        }
      }
    }
  }

  const curriculumRows: string[][] = [];
  const groups: JwxtTrainingProgramGroup[] = [];
  const mxhTable = doc.querySelector('table#mxh');
  if (mxhTable) {
    let currentTitle = '';
    let currentCourses: JwxtTrainingProgramCourse[] = [];
    let summaryCredits = '';
    let summaryHours = '';

    const flushGroup = () => {
      if (!currentTitle && currentCourses.length === 0) return;
      groups.push({
        title: currentTitle || '课程设置',
        courses: currentCourses,
        summaryCredits,
        summaryTotalHours: summaryHours,
      });
      currentTitle = '';
      currentCourses = [];
      summaryCredits = '';
      summaryHours = '';
    };

    for (const row of mxhTable.querySelectorAll('tr')) {
      const rawCells = row.querySelectorAll('th, td').map((c) => cleanText(c.text));
      const nonEmpty = rawCells.filter((t) => t.length > 0);
      if (nonEmpty.length > 0) curriculumRows.push(nonEmpty);
      if (rawCells.length === 0) continue;

      const first = rawCells[0]!;
      if (first === '课程体系' || first === '讲课学时' || rawCells.length < 8) {
        continue;
      }
      if (first === '小计' || first === '合计') {
        summaryCredits = rawCells.length > 1 ? rawCells[1]! : '';
        summaryHours = rawCells.length > 6 ? rawCells[6]! : '';
        if (first === '小计') flushGroup();
        continue;
      }
      if (rawCells.length >= 13) {
        if (currentCourses.length > 0) flushGroup();
        currentTitle = first;
        currentCourses.push(parseProgramCourse(rawCells, 1));
      } else if (rawCells.length === 12) {
        currentCourses.push(parseProgramCourse(rawCells, 0));
      }
    }
    flushGroup();
  }

  return { sections, curriculumRows, objectives, groups };
}

export function parseJwxtAjaxOptions(jsonBody: string): JwxtOption[] {
  const decoded = JSON.parse(jsonBody);
  if (!Array.isArray(decoded)) return [];
  const options: JwxtOption[] = [];
  for (const item of decoded) {
    if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      const value = String(obj.dm ?? '').trim();
      const label = String(obj.dmmc ?? '').trim();
      if (value || label) options.push({ value, label });
    }
  }
  return options;
}

export function parseJwxtSectionCount(jsonBody: string): number {
  const decoded = JSON.parse(jsonBody);
  if (decoded && typeof decoded === 'object' && typeof (decoded as Record<string, unknown>).mtdjs === 'number') {
    return Math.trunc((decoded as Record<string, unknown>).mtdjs as number);
  }
  return 0;
}

export function parseJwxtGradeQueryOptions(
  queryHtml: string,
  frameHtml?: string,
): JwxtGradeQueryOptions {
  const doc = parseHtml(queryHtml);
  const semesters = readSelect(doc, ['kksj']);
  const courseNatures = readSelect(doc, ['kcxz']);
  const displayModes = readSelect(doc, ['xsfs']);

  let defaultSemester = '';
  if (frameHtml) {
    const frameDoc = parseHtml(frameHtml);
    for (const frame of frameDoc.querySelectorAll('frame, iframe')) {
      const src = frame.getAttribute('src') ?? '';
      if (!src.includes('cjcx_list')) continue;
      const match = /[?&]kksj=([^&#\s]+)/.exec(src);
      if (match?.[1]) {
        defaultSemester = decodeURIComponent(match[1].replace(/\+/g, ' ')).trim();
        break;
      }
    }
  }
  if (!defaultSemester && semesters.selectedValue) {
    defaultSemester = semesters.selectedValue;
  }

  return {
    semesters: semesters.options,
    defaultSemester,
    courseNatures: courseNatures.options,
    displayModes: displayModes.options,
  };
}

export function parseJwxtGrades(html: string): JwxtGradeResult {
  const doc = parseHtml(html);
  const table = doc.querySelector('table#dataList') ?? doc.querySelector('table.layui-table');

  const bodyEl = doc.querySelector('body') ?? doc;
  const bodyText = cleanText(bodyEl.text);
  let conditionText = '';
  const condMatch = /查询条件[：:]\s*(\S+)/.exec(bodyText);
  if (condMatch?.[1]) {
    conditionText = condMatch[1].trim();
  }

  let summary: JwxtGradeSummary | null = null;
  const countMatch = /所修门数[：:]\s*([^\s]+)/.exec(bodyText);
  const creditMatch = /所修总学分[：:]\s*([^\s]+)/.exec(bodyText);
  const gpaMatch = /平均学分绩点[：:]\s*([^\s]+)/.exec(bodyText);
  const avgMatch = /平均成绩[：:]\s*([^\s]+)/.exec(bodyText);
  if (countMatch || creditMatch || gpaMatch || avgMatch) {
    summary = {
      courseCount: countMatch?.[1] ?? '',
      totalCredits: creditMatch?.[1] ?? '',
      averageGpa: gpaMatch?.[1] ?? '',
      averageScore: avgMatch?.[1] ?? '',
    };
  }

  if (!table) {
    return { conditionText, summary, items: [] };
  }
  const rows = table.querySelectorAll('tr');
  if (rows.length < 2) {
    return { conditionText, summary, items: [] };
  }

  const items: JwxtGradeItem[] = [];
  for (let i = 1; i < rows.length; i++) {
    const cols = rows[i]!.querySelectorAll('td, th');
    if (cols.length < 16) continue;
    const courseName = cleanText(cols[3]!.text);
    if (!courseName) continue;

    items.push({
      index: cleanText(cols[0]!.text),
      semester: cleanText(cols[1]!.text),
      courseCode: cleanText(cols[2]!.text),
      courseName,
      score: cleanText(cols[4]!.text),
      dailyScore: cleanText(cols[5]!.text),
      finalScore: cleanText(cols[6]!.text),
      scoreFlag: cleanText(cols[7]!.text),
      credits: cleanText(cols[8]!.text),
      totalHours: cleanText(cols[9]!.text),
      gpa: cleanText(cols[10]!.text),
      makeupSemester: cleanText(cols[11]!.text),
      assessmentMethod: cleanText(cols[12]!.text),
      examNature: cleanText(cols[13]!.text),
      courseAttribute: cleanText(cols[14]!.text),
      courseNature: cleanText(cols[15]!.text),
    });
  }

  return { conditionText, summary, items };
}

export function parseJwxtQueryOptions(html: string): JwxtQueryOptions {
  const doc = parseHtml(html);
  const semesterRes = readSelect(doc, ['xnxqh', 'xnxq01id', 'xnxqid']);
  return {
    semesters: semesterRes.options,
    defaultSemester: semesterRes.selectedValue,
    sectionModes: readSelect(doc, ['kbjcmsid']).options,
    departments: readSelect(doc, ['skyx']).options,
    grades: readSelect(doc, ['sknj']).options,
    teacherTitles: readSelect(doc, ['jszc']).options,
    campuses: readSelect(doc, ['xqid']).options,
    offeringDepartments: readSelect(doc, ['kkyx']).options,
    courseAttributes: readSelect(doc, ['zzdKcSX']).options,
    weeks: readSelect(doc, ['zc1', 'zc']).options,
    weekdays: readSelect(doc, ['skxq1']).options,
  };
}

// Backwards-compatible aliases used by origin/main v0.2.9 tests.
export {
  parseJwxtAjaxOptions as parseAjaxOptions,
  parseJwxtMatrixTimetable as parseMatrixTimetable,
  parseJwxtPersonalTimetable as parsePersonalTimetable,
  parseJwxtQueryOptions as parseQueryOptions,
  parseJwxtScheduleAdjustments as parseScheduleAdjustments,
  parseJwxtSectionCount as parseSectionCount,
  parseJwxtTrainingPlanExecution as parseTrainingPlanExecution,
  parseJwxtTrainingProgram as parseTrainingProgram,
};
