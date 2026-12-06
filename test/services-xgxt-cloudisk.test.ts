import { describe, expect, it } from 'vitest';
import { decodeGbkBytes } from '../src/core/gbk';
import {
  arbitrateBackupTracks,
  buildUniqueBackupFileName,
  normalizeBackupDocument,
  parseBackupFileName,
  parseCloudiskListEntries,
} from '../src/domains/cloudisk/rules';
import { parseRepairOrdersResponse } from '../src/domains/services/repair';
import {
  parseSunshineFormHtml,
  parseSunshineLettersJson,
  parseSunshineTicketDetailJson,
} from '../src/domains/services/sunshine';
import { parseLeaveRecordsJson } from '../src/domains/xgxt/parser';
import {
  assertMatchesSchema,
  readFixtureBytes,
  readFixtureJson,
} from './support/fixture-helper';

describe('Sunshine, Repair, XGXT & Cloudisk parsers (fixture & schema parity)', () => {
  it('sunshine/form-lying-utf8.html decodes GBK despite UTF-8 meta tag', () => {
    const bytes = readFixtureBytes('sunshine', 'form-lying-utf8.html');
    const html = decodeGbkBytes(bytes);
    expect(html).not.toContain('\uFFFD');
    const parsed = parseSunshineFormHtml(html);
    expect(Array.isArray(parsed.departments)).toBe(true);
  });

  it('sunshine/letters-gbk.json matches expected-letters.json and schema-letters.json', () => {
    const raw = JSON.parse(decodeGbkBytes(readFixtureBytes('sunshine', 'letters-gbk.json')));
    const parsed = parseSunshineLettersJson(raw);
    const expected = readFixtureJson('sunshine', 'expected-letters.json');
    expect(parsed).toEqual(expected);
    assertMatchesSchema('sunshine', 'schema-letters.json', parsed);
  });

  it('sunshine/ticket-detail-gbk.json matches expected-ticket-detail.json and schema-ticket-detail.json', () => {
    const raw = JSON.parse(decodeGbkBytes(readFixtureBytes('sunshine', 'ticket-detail-gbk.json')));
    const parsed = parseSunshineTicketDetailJson(raw);
    const expected = readFixtureJson('sunshine', 'expected-ticket-detail.json');
    expect(parsed).toEqual(expected);
    assertMatchesSchema('sunshine', 'schema-ticket-detail.json', parsed);
  });

  it('repair-orders/order-list.json matches expected-order-list.json and schema-order-list.json', () => {
    const raw = readFixtureJson<Record<string, unknown>>('repair-orders', 'order-list.json');
    const parsed = parseRepairOrdersResponse(raw);
    const expected = readFixtureJson('repair-orders', 'expected-order-list.json');
    expect(parsed).toEqual(expected);
    assertMatchesSchema('repair-orders', 'schema-order-list.json', parsed);
  });

  it('xgxt-leave/apply-stu-list.json matches expected-records.json and schema-records.json', () => {
    const raw = readFixtureJson<Record<string, unknown>>('xgxt-leave', 'apply-stu-list.json');
    const parsed = parseLeaveRecordsJson(raw);
    const expected = readFixtureJson('xgxt-leave', 'expected-records.json');
    expect(parsed).toEqual(expected);
    assertMatchesSchema('xgxt-leave', 'schema-records.json', parsed);
  });

  it('cloudisk-backup/listing-both-tracks.json & modern-document.json match schemas', () => {
    const listingRaw = readFixtureJson<Record<string, unknown>>(
      'cloudisk-backup',
      'listing-both-tracks.json',
    );
    const entries = parseCloudiskListEntries(listingRaw);
    const branch = arbitrateBackupTracks(entries);
    const modernList = entries.filter((e) => parseBackupFileName(e.name)?.track === 'modern');
    const legacyList = entries.filter((e) => parseBackupFileName(e.name)?.track === 'legacy');
    assertMatchesSchema('cloudisk-backup', 'schema-listing.json', {
      entries,
      arbitration: {
        branch: branch.kind,
        modern: branch.kind === 'merged' ? branch.modernEntry.name : '',
        legacy: branch.kind === 'merged' ? branch.legacyEntry.name : '',
        modernStamp: branch.kind === 'merged' ? parseBackupFileName(branch.modernEntry.name)?.stamp ?? '' : '',
        legacyStamp: branch.kind === 'merged' ? parseBackupFileName(branch.legacyEntry.name)?.stamp ?? '' : '',
      },
      counts: {
        modern: modernList.length,
        legacy: legacyList.length,
      },
    });

    const docRaw = readFixtureJson<Record<string, unknown>>(
      'cloudisk-backup',
      'modern-document.json',
    );
    const doc = normalizeBackupDocument(docRaw);
    const expectedDoc = readFixtureJson('cloudisk-backup', 'expected-document.json');
    expect(doc).toEqual(expectedDoc);
    assertMatchesSchema('cloudisk-backup', 'schema-document.json', doc);
  });

  it('cloudisk-backup dual-track arbitration & unique filename rules work', () => {
    expect(parseBackupFileName('chilleast-modern-20261126-213000.json')).toEqual({
      slot: 'b',
      stamp: '20261126-213000',
      track: 'modern',
    });
    expect(parseBackupFileName('chilleast-backup-a-20261126-213000.json')).toEqual({
      slot: 'a',
      stamp: '20261126-213000',
      track: 'legacy',
    });

    const entries = [
      { id: '1', encryptedId: 'e1', name: 'chilleast-modern-20261126-213000.json', puid: 1 },
      { id: '2', encryptedId: 'e2', name: 'chilleast-backup-b-20261127-090000.json', puid: 1 },
    ];
    const branch = arbitrateBackupTracks(entries);
    expect(branch.kind).toBe('merged');

    const now = new Date('2026-11-26T13:30:00Z'); // 21:30:00 Beijing
    const unique = buildUniqueBackupFileName(
      'modern',
      now,
      new Set(['chilleast-modern-20261126-213000.json']),
    );
    expect(unique).toBe('chilleast-modern-20261126-213001.json');
  });
});
