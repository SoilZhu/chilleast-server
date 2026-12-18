import { Hono } from 'hono';
import type { Env } from '../../env';
import { BadRequestError, okJson } from '../../core/errors';
import { requireSession } from '../../core/middleware';
import {
  fetchAdjustmentOptions,
  fetchBuildings,
  fetchClassTimetable,
  fetchClassroomTimetable,
  fetchCourseTimetable,
  fetchMajors,
  fetchMatrixFilterOptions,
  fetchPersonalTimetable,
  fetchPersonalTimetableOptions,
  fetchScheduleAdjustments,
  fetchSectionCount,
  fetchTeacherTimetable,
  fetchTrainingPlanExecution,
  fetchTrainingProgram,
  type JwxtClassTimetableFilter,
  type JwxtClassroomTimetableFilter,
  type JwxtCourseTimetableFilter,
  type JwxtTeacherTimetableFilter,
} from './gateway';
import { DEFAULT_JWXT_KBJCMS_ID, type JwxtMatrixQueryType } from './parser';

const MATRIX_TYPES = new Set<JwxtMatrixQueryType>([
  'classTimetable',
  'teacherTimetable',
  'classroomTimetable',
  'courseTimetable',
]);

export const jwxtRoutes = new Hono<{ Bindings: Env }>();
jwxtRoutes.use('*', requireSession);

jwxtRoutes.get('/options/personal', async (c) => {
  const session = c.get('session');
  return okJson(c, await fetchPersonalTimetableOptions(session));
});

jwxtRoutes.get('/options/matrix', async (c) => {
  const session = c.get('session');
  const rawType = (c.req.query('type') ?? 'classTimetable').trim() as JwxtMatrixQueryType;
  if (!MATRIX_TYPES.has(rawType)) {
    throw new BadRequestError('无效的课表查询类型 type 参数', 'bad_request');
  }
  return okJson(c, await fetchMatrixFilterOptions(session, rawType));
});

jwxtRoutes.get('/options/adjustments', async (c) => {
  const session = c.get('session');
  return okJson(c, await fetchAdjustmentOptions(session));
});

jwxtRoutes.get('/timetable/personal', async (c) => {
  const session = c.get('session');
  const semester = c.req.query('semester');
  const week = c.req.query('week');
  const kbjcmsId = c.req.query('kbjcmsId');
  return okJson(c, await fetchPersonalTimetable(session, { semester, week, kbjcmsId }));
});

jwxtRoutes.post('/timetable/class', async (c) => {
  const session = c.get('session');
  const body = await c.req.json<Partial<JwxtClassTimetableFilter>>();
  const semester = body.semester?.trim();
  if (!semester) {
    throw new BadRequestError('缺少 semester 参数', 'bad_request');
  }
  return okJson(c, await fetchClassTimetable(session, { ...body, semester }));
});

jwxtRoutes.post('/timetable/teacher', async (c) => {
  const session = c.get('session');
  const body = await c.req.json<Partial<JwxtTeacherTimetableFilter>>();
  const semester = body.semester?.trim();
  if (!semester) {
    throw new BadRequestError('缺少 semester 参数', 'bad_request');
  }
  return okJson(c, await fetchTeacherTimetable(session, { ...body, semester }));
});

jwxtRoutes.post('/timetable/classroom', async (c) => {
  const session = c.get('session');
  const body = await c.req.json<Partial<JwxtClassroomTimetableFilter>>();
  const semester = body.semester?.trim();
  if (!semester) {
    throw new BadRequestError('缺少 semester 参数', 'bad_request');
  }
  return okJson(c, await fetchClassroomTimetable(session, { ...body, semester }));
});

jwxtRoutes.post('/timetable/course', async (c) => {
  const session = c.get('session');
  const body = await c.req.json<Partial<JwxtCourseTimetableFilter>>();
  const semester = body.semester?.trim();
  if (!semester) {
    throw new BadRequestError('缺少 semester 参数', 'bad_request');
  }
  return okJson(c, await fetchCourseTimetable(session, { ...body, semester }));
});

jwxtRoutes.get('/majors', async (c) => {
  const session = c.get('session');
  const departmentId = c.req.query('departmentId')?.trim();
  if (!departmentId) {
    throw new BadRequestError('缺少 departmentId 参数', 'bad_request');
  }
  const grade = c.req.query('grade') ?? '';
  return okJson(c, await fetchMajors(session, departmentId, grade));
});

jwxtRoutes.get('/buildings', async (c) => {
  const session = c.get('session');
  const campusId = c.req.query('campusId')?.trim();
  if (!campusId) {
    throw new BadRequestError('缺少 campusId 参数', 'bad_request');
  }
  return okJson(c, await fetchBuildings(session, campusId));
});

jwxtRoutes.get('/section-count', async (c) => {
  const session = c.get('session');
  const semester = c.req.query('semester')?.trim();
  if (!semester) {
    throw new BadRequestError('缺少 semester 参数', 'bad_request');
  }
  const kbjcmsId = c.req.query('kbjcmsId') ?? DEFAULT_JWXT_KBJCMS_ID;
  const sectionCount = await fetchSectionCount(session, semester, kbjcmsId);
  return okJson(c, { sectionCount });
});

jwxtRoutes.get('/adjustments', async (c) => {
  const session = c.get('session');
  const semester = c.req.query('semester')?.trim();
  if (!semester) {
    throw new BadRequestError('缺少 semester 参数', 'bad_request');
  }
  return okJson(c, await fetchScheduleAdjustments(session, semester));
});

jwxtRoutes.get('/training-program', async (c) => {
  const session = c.get('session');
  return okJson(c, await fetchTrainingProgram(session));
});

jwxtRoutes.get('/training-plan', async (c) => {
  const session = c.get('session');
  const select = c.req.query('select') ?? '';
  return okJson(c, await fetchTrainingPlanExecution(session, select));
});
