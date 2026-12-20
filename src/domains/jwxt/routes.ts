import { Hono } from 'hono';
import type { Env } from '../../env';
import { BadRequestError, okJson } from '../../core/errors';
import { requireSession } from '../../core/middleware';
import {
  fetchJwxtAdjustmentOptions,
  fetchJwxtBuildings,
  fetchJwxtGradeQueryOptions,
  fetchJwxtGrades,
  fetchJwxtMajors,
  fetchJwxtMatrixFilterOptions,
  fetchJwxtMatrixTimetable,
  fetchJwxtPersonalTimetable,
  fetchJwxtPersonalTimetableOptions,
  fetchJwxtScheduleAdjustments,
  fetchJwxtSectionCount,
  fetchJwxtTrainingPlanExecution,
  fetchJwxtTrainingProgram,
} from './gateway';
import { DEFAULT_JWXT_KBJCMS_ID, type JwxtMatrixQueryType } from './parser';

export const jwxtRoutes = new Hono<{ Bindings: Env }>();
jwxtRoutes.use('*', requireSession);

const VALID_MATRIX_TYPES = new Set<JwxtMatrixQueryType>(['class', 'teacher', 'classroom', 'course']);

jwxtRoutes.get('/timetable/options', async (c) =>
  okJson(c, await fetchJwxtPersonalTimetableOptions(c.get('session'))),
);

jwxtRoutes.get('/timetable', async (c) => {
  const semester = c.req.query('semester')?.trim() || undefined;
  const week = c.req.query('week')?.trim() || undefined;
  const kbjcmsId = c.req.query('kbjcmsId')?.trim() || undefined;
  return okJson(c, await fetchJwxtPersonalTimetable(c.get('session'), { semester, week, kbjcmsId }));
});

jwxtRoutes.get('/matrix/:type/options', async (c) => {
  const type = c.req.param('type') as JwxtMatrixQueryType;
  if (!VALID_MATRIX_TYPES.has(type)) {
    throw new BadRequestError(`不支持的课表类型: ${type}`, 'bad_request');
  }
  return okJson(c, await fetchJwxtMatrixFilterOptions(c.get('session'), type));
});

function normalizeMatrixFields(
  type: JwxtMatrixQueryType,
  input: Record<string, unknown>,
): Record<string, string> {
  const s = (k: string, fallback = '') => (input[k] != null ? String(input[k]) : fallback);
  // If caller already passes raw JWXT form keys, preserve them directly.
  if ('xnxqh' in input) {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(input)) {
      if (v != null) out[k] = String(v);
    }
    return out;
  }
  const common: Record<string, string> = {
    xnxqh: s('semester'),
    kbjcmsid: s('kbjcmsId', DEFAULT_JWXT_KBJCMS_ID),
    skyx: s('departmentId'),
    zc1: s('weekStart'),
    zc2: s('weekEnd'),
    skxq1: s('weekdayStart'),
    skxq2: s('weekdayEnd'),
    jc1: s('sectionStart'),
    jc2: s('sectionEnd'),
  };
  switch (type) {
    case 'class':
      return {
        ...common,
        sknj: s('grade'),
        skzy: s('majorId'),
        skbjid: s('classId'),
        skbj: s('className'),
      };
    case 'teacher':
      return {
        ...common,
        jszc: s('titleCode'),
        skjsid: s('teacherId'),
        skjs: s('teacherName'),
      };
    case 'classroom':
      return {
        ...common,
        xqid: s('campusId'),
        jzwid: s('buildingId'),
        skjsid: s('roomId'),
        skjs: s('roomName'),
      };
    case 'course':
      return {
        ...common,
        kkyx: s('offeringDepartmentId'),
        zzdKcSX: s('courseAttribute'),
        kcid: s('courseId'),
        kcmc: s('courseName'),
      };
  }
}

jwxtRoutes.post('/matrix/:type', async (c) => {
  const type = c.req.param('type') as JwxtMatrixQueryType;
  if (!VALID_MATRIX_TYPES.has(type)) {
    throw new BadRequestError(`不支持的课表类型: ${type}`, 'bad_request');
  }
  const fields = await c.req.json<Record<string, unknown>>();
  return okJson(c, await fetchJwxtMatrixTimetable(c.get('session'), type, normalizeMatrixFields(type, fields)));
});

jwxtRoutes.get('/majors', async (c) => {
  const departmentId = c.req.query('departmentId')?.trim();
  if (!departmentId) throw new BadRequestError('缺少 departmentId 参数', 'bad_request');
  const grade = c.req.query('grade')?.trim() ?? '';
  return okJson(c, await fetchJwxtMajors(c.get('session'), departmentId, grade));
});

jwxtRoutes.get('/buildings', async (c) => {
  const campusId = c.req.query('campusId')?.trim();
  if (!campusId) throw new BadRequestError('缺少 campusId 参数', 'bad_request');
  return okJson(c, await fetchJwxtBuildings(c.get('session'), campusId));
});

jwxtRoutes.get('/section-count', async (c) => {
  const semester = c.req.query('semester')?.trim();
  if (!semester) throw new BadRequestError('缺少 semester 参数', 'bad_request');
  const kbjcmsId = c.req.query('kbjcmsId')?.trim() || DEFAULT_JWXT_KBJCMS_ID;
  const count = await fetchJwxtSectionCount(c.get('session'), semester, kbjcmsId);
  return okJson(c, { count });
});

jwxtRoutes.get('/adjustments/options', async (c) =>
  okJson(c, await fetchJwxtAdjustmentOptions(c.get('session'))),
);

jwxtRoutes.get('/adjustments', async (c) => {
  const semester = c.req.query('semester')?.trim();
  if (!semester) throw new BadRequestError('缺少 semester 参数', 'bad_request');
  return okJson(c, await fetchJwxtScheduleAdjustments(c.get('session'), semester));
});

jwxtRoutes.get('/training-program', async (c) =>
  okJson(c, await fetchJwxtTrainingProgram(c.get('session'))),
);

jwxtRoutes.get('/training-plan', async (c) => {
  const select = c.req.query('select')?.trim() ?? '';
  return okJson(c, await fetchJwxtTrainingPlanExecution(c.get('session'), select));
});

jwxtRoutes.get('/grades/options', async (c) =>
  okJson(c, await fetchJwxtGradeQueryOptions(c.get('session'))),
);

jwxtRoutes.get('/grades', async (c) => {
  const semester = c.req.query('semester')?.trim() ?? '';
  const courseNature = c.req.query('courseNature')?.trim() ?? '';
  const courseName = c.req.query('courseName')?.trim() ?? '';
  const displayMode = c.req.query('displayMode')?.trim() || 'all';
  const showMakeupRetake = c.req.query('showMakeupRetake') === 'true';
  return okJson(
    c,
    await fetchJwxtGrades(c.get('session'), {
      semester,
      courseNature,
      courseName,
      displayMode,
      showMakeupRetake,
    }),
  );
});

jwxtRoutes.post('/grades', async (c) => {
  const body = await c.req.json<{
    semester?: string;
    courseNature?: string;
    courseName?: string;
    displayMode?: string;
    showMakeupRetake?: boolean;
  }>();
  return okJson(c, await fetchJwxtGrades(c.get('session'), body));
});
