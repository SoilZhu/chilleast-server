import { describe, expect, it } from 'vitest';
import {
  extractFirstWeekMonday,
  isYdjwxtAuthError,
  parseClassroomsJson,
  parseExamDetailHtml,
  parseExamListHtml,
  parseScoreList,
  parseSemesterList,
  parseWeekJson,
} from '../src/domains/academic/parser';
import { assertMatchesSchema, readFixtureJson, readFixtureText } from './support/fixture-helper';

describe('Academic parsers (fixture & schema parity)', () => {
  it('timetable/week-json.json matches expected-week.json and schema-week.json', () => {
    const raw = readFixtureJson<Record<string, unknown>>('timetable', 'week-json.json');
    const expected = readFixtureJson<{ firstWeekMonday: string; courses: unknown[] }>(
      'timetable',
      'expected-week.json',
    );
    const parsed = {
      firstWeekMonday: extractFirstWeekMonday(raw),
      courses: parseWeekJson(raw),
    };
    expect(parsed).toEqual(expected);
    assertMatchesSchema('timetable', 'schema-week.json', parsed);
  });

  it('scores/semester-list.json matches expected-semesters.json and schema-semesters.json', () => {
    const raw = readFixtureJson<{ data: unknown[] }>('scores', 'semester-list.json');
    const expected = readFixtureJson('scores', 'expected-semesters.json');
    const parsed = parseSemesterList(raw.data);
    expect(parsed).toEqual(expected);
    assertMatchesSchema('scores', 'schema-semesters.json', parsed);
  });

  it('scores/term-gpa.json matches expected-scores.json and schema-scores.json', () => {
    const raw = readFixtureJson<{ data: unknown[] }>('scores', 'term-gpa.json');
    const expected = readFixtureJson('scores', 'expected-scores.json');
    const parsed = parseScoreList(raw.data);
    expect(parsed).toEqual(expected);
    assertMatchesSchema('scores', 'schema-scores.json', parsed);
  });

  it('scores/token-expired.json is detected as auth error', () => {
    const raw = readFixtureJson<{ code?: string; Msg?: string }>('scores', 'token-expired.json');
    expect(isYdjwxtAuthError(raw.code, raw.Msg)).toBe(true);
  });

  it('classrooms/refresh-json.json matches expected-rooms.json and schema-rooms.json', () => {
    const raw = readFixtureJson<Record<string, unknown>>('classrooms', 'refresh-json.json');
    const expected = readFixtureJson('classrooms', 'expected-rooms.json');
    const parsed = parseClassroomsJson(raw);
    expect(parsed).toEqual(expected);
    assertMatchesSchema('classrooms', 'schema-rooms.json', parsed);
  });

  it('exams/exam-list.html & exam detail HTML match expected-exam-detail.json and schema-exam-detail.json', () => {
    const listHtml = readFixtureText('exams', 'exam-list.html');
    const listItems = parseExamListHtml(listHtml);
    const detailHtml = `
      <div id="watermark-wrapper"></div>
      <div style="z-index:100">
        <p>姓名：张三 学号：202440800000</p>
        <p>开始时间：2026-09-10 19:00</p>
        <p>结束时间：2026-09-10 19:30</p>
      </div>
    `;
    const detail = parseExamDetailHtml(detailHtml);
    const expected = readFixtureJson('exams', 'expected-exam-detail.json');
    const parsed = { listItems, detail };
    expect(parsed).toEqual(expected);
    assertMatchesSchema('exams', 'schema-exam-detail.json', parsed);
  });
});
