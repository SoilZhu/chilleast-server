import { describe, expect, it } from 'vitest';
import {
  deepScanCampusCardInfo,
  isBedHtmlValid,
  isCampusCardErrorHtml,
  parseCampusCardInfoText,
  parseDormitoryHtml,
  parsePaymentCodeHtml,
} from '../src/domains/campus/parser';
import {
  parseBookDetailHtml,
  parseBookSearchHtml,
  parseUsedSeats,
} from '../src/domains/library/parser';
import { assertMatchesSchema, readFixtureJson, readFixtureText } from './support/fixture-helper';

describe('Library & Campus Life parsers (fixture & schema parity)', () => {
  it('library/search-list.html matches expected-book-search.json and schema-book-search.json', () => {
    const html = readFixtureText('library', 'search-list.html');
    const parsed = parseBookSearchHtml(html);
    const expected = readFixtureJson('library', 'expected-book-search.json');
    expect(parsed).toEqual(expected);
    assertMatchesSchema('library', 'schema-book-search.json', parsed);
  });

  it('library/book-detail.html matches expected-book-detail.json and schema-book-detail.json', () => {
    const html = readFixtureText('library', 'book-detail.html');
    const parsed = parseBookDetailHtml(html);
    const expected = readFixtureJson('library', 'expected-book-detail.json');
    expect(parsed).toEqual(expected);
    assertMatchesSchema('library', 'schema-book-detail.json', parsed);
  });

  it('library/seat-info.json matches expected-seat-match.json and schema-seat-match.json', () => {
    const seatInfo = readFixtureJson<{ data: Record<string, unknown> }>('library', 'seat-info.json');
    const expected = readFixtureJson<{ matchedSeat: unknown; usedSeats: string[] }>(
      'library',
      'expected-seat-match.json',
    );
    const parsed = {
      matchedSeat: seatInfo.data.matchReserve ?? seatInfo.data,
      usedSeats: parseUsedSeats({}),
    };
    expect(parsed).toEqual(expected);
    assertMatchesSchema('library', 'schema-seat-match.json', parsed);
  });

  it('campus-card/virtualcard.html matches expected-payment-code.json and schema-payment-code.json', () => {
    const html = readFixtureText('campus-card', 'virtualcard.html');
    const pc = parsePaymentCodeHtml(html);
    const info = pc.infoText ? parseCampusCardInfoText(pc.infoText) : null;
    const parsed = { ...pc, info };
    const expected = readFixtureJson('campus-card', 'expected-payment-code.json');
    expect(parsed).toEqual(expected);
    assertMatchesSchema('campus-card', 'schema-payment-code.json', parsed);
  });

  it('campus-card/finserv-home.html matches expected-home-scan.json and schema-home-scan.json', () => {
    const html = readFixtureText('campus-card', 'finserv-home.html');
    const parsed = {
      deepScanInfo: deepScanCampusCardInfo(html),
      isErrorOrExpiredHtml: isCampusCardErrorHtml(html),
    };
    const expected = readFixtureJson('campus-card', 'expected-home-scan.json');
    expect(parsed).toEqual(expected);
    assertMatchesSchema('campus-card', 'schema-home-scan.json', parsed);
  });

  it('dormitory/dorm-page.html matches expected-dormitory.json and schema-dormitory.json', () => {
    const html = readFixtureText('dormitory', 'dorm-page.html');
    const parsed = {
      isBedHtmlValid: isBedHtmlValid(200, html),
      info: parseDormitoryHtml(html),
    };
    const expected = readFixtureJson('dormitory', 'expected-dormitory.json');
    expect(parsed).toEqual(expected);
    assertMatchesSchema('dormitory', 'schema-dormitory.json', parsed);
  });
});
