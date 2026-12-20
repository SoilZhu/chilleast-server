import { Hono } from 'hono';
import type { Env } from '../../env';
import { BadRequestError, okJson } from '../../core/errors';
import { requireSession } from '../../core/middleware';
import {
  fetchClassroomOptions,
  fetchExams,
  fetchScores,
  fetchSemesters,
  fetchStudentProfile,
  fetchTimetable,
  queryClassrooms,
} from './gateway';

export const academicRoutes = new Hono<{ Bindings: Env }>();
academicRoutes.use('*', requireSession);

academicRoutes.get('/timetable', async (c) => {
  const session = c.get('session');
  const weekParam = c.req.query('week');
  const week = weekParam ? Number.parseInt(weekParam, 10) : undefined;
  if (weekParam && (Number.isNaN(week) || week! < 1 || week! > 30)) {
    throw new BadRequestError('week 参数无效', 'bad_request');
  }
  const raw = c.req.query('raw') !== 'false' && Boolean(week);
  const result = await fetchTimetable(session, { week, raw });
  if (raw && result.raw) {
    return okJson(c, result.raw);
  }
  return okJson(c, {
    courses: result.courses,
    firstWeekMonday: c.req.query('firstWeekMonday') ?? result.firstWeekMonday,
  });
});

academicRoutes.get('/semesters', async (c) => {
  const session = c.get('session');
  const list = await fetchSemesters(session);
  return okJson(c, list);
});

academicRoutes.get('/scores', async (c) => {
  const session = c.get('session');
  const semester = c.req.query('semester')?.trim();
  if (!semester) {
    throw new BadRequestError('缺少 semester 参数', 'bad_request');
  }
  const scores = await fetchScores(session, semester);
  return okJson(c, scores);
});

academicRoutes.get('/exams', async (c) => {
  const session = c.get('session');
  const exams = await fetchExams(session);
  return okJson(c, exams);
});

academicRoutes.get('/student-profile', async (c) => {
  const session = c.get('session');
  const profile = await fetchStudentProfile(session);
  return okJson(c, profile);
});

academicRoutes.get('/classrooms', async (c) => {
  const session = c.get('session');
  const optionsFlag = c.req.query('options') === 'true';
  const date = c.req.query('date')?.trim();
  const nodeId = c.req.query('nodeId')?.trim() ?? c.req.query('jc')?.trim();

  if (optionsFlag || (!date && !nodeId)) {
    const campusId = c.req.query('campusId') ?? '';
    const options = await fetchClassroomOptions(session, campusId);
    return okJson(c, options);
  }
  if (!date || !nodeId) {
    throw new BadRequestError('查询空教室需要 date 与 nodeId/jc 参数', 'bad_request');
  }

  const rooms = await queryClassrooms(session, {
    date,
    nodeId,
    buildingId: c.req.query('buildingId') ?? c.req.query('building') ?? '',
    roomTypeCode: c.req.query('roomTypeCode') ?? '',
  });
  return okJson(c, rooms);
});

academicRoutes.get('/profile', async (c) => {
  const session = c.get('session');
  const profile = await fetchStudentProfile(session);
  return okJson(c, profile);
});
