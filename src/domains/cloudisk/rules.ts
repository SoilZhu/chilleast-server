export type BackupTrack = 'modern' | 'legacy';

export interface CloudiskEntry {
  id: string;
  encryptedId: string;
  name: string;
  puid: number | string;
  [key: string]: unknown;
}

export interface BackupFileInfo {
  slot: string;
  stamp: string;
  track: BackupTrack;
}

const LEGACY_RE = /^chilleast-backup-([ab])-(\d{8}-\d{6})\.json$/;
const MODERN_RE = /^chilleast-modern-(\d{8}-\d{6})\.json$/;

export function parseBackupFileName(name: string): BackupFileInfo | null {
  const legacy = LEGACY_RE.exec(name);
  if (legacy?.[1] && legacy[2]) {
    return { slot: legacy[1], stamp: legacy[2], track: 'legacy' };
  }
  const modern = MODERN_RE.exec(name);
  if (modern?.[1]) {
    return { slot: 'b', stamp: modern[1], track: 'modern' };
  }
  return null;
}

export function buildBeijingStamp(date: Date = new Date()): string {
  const bj = new Date(date.getTime() + 8 * 3600 * 1000);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${bj.getUTCFullYear()}${two(bj.getUTCMonth() + 1)}${two(bj.getUTCDate())}-${two(bj.getUTCHours())}${two(bj.getUTCMinutes())}${two(bj.getUTCSeconds())}`;
}

export function buildBackupFileName(track: BackupTrack, date: Date = new Date()): string {
  const stamp = buildBeijingStamp(date);
  return track === 'modern' ? `chilleast-modern-${stamp}.json` : `chilleast-backup-b-${stamp}.json`;
}

export function buildUniqueBackupFileName(
  track: BackupTrack,
  date: Date,
  existingNames: Set<string>,
): string {
  let shifted = new Date(date.getTime());
  let name = buildBackupFileName(track, shifted);
  for (let i = 0; i < 3600 && existingNames.has(name); i++) {
    shifted = new Date(shifted.getTime() + 1000);
    name = buildBackupFileName(track, shifted);
  }
  return name;
}

export function usableOfTrack(
  entries: CloudiskEntry[],
  track: BackupTrack,
): Array<{ entry: CloudiskEntry; stamp: string }> {
  const usable: Array<{ entry: CloudiskEntry; stamp: string }> = [];
  for (const entry of entries) {
    const parsed = parseBackupFileName(entry.name);
    if (!parsed || parsed.track !== track) continue;
    if (!entry.id || !entry.encryptedId) continue;
    usable.push({ entry, stamp: parsed.stamp });
  }
  usable.sort((a, b) => {
    if (a.stamp !== b.stamp) return a.stamp < b.stamp ? 1 : -1;
    return String(b.entry.id).localeCompare(String(a.entry.id));
  });
  return usable;
}

export type ArbitrationBranch =
  | { kind: 'none' }
  | { kind: 'modern'; entry: CloudiskEntry }
  | { kind: 'legacy-only'; entry: CloudiskEntry }
  | { kind: 'merged'; modernEntry: CloudiskEntry; legacyEntry: CloudiskEntry };

export function arbitrateBackupTracks(entries: CloudiskEntry[]): ArbitrationBranch {
  const modernList = usableOfTrack(entries, 'modern');
  const legacyList = usableOfTrack(entries, 'legacy');
  const bestModern = modernList[0];
  const bestLegacy = legacyList[0];

  if (!bestModern && !bestLegacy) return { kind: 'none' };
  if (bestModern && !bestLegacy) return { kind: 'modern', entry: bestModern.entry };
  if (!bestModern && bestLegacy) return { kind: 'legacy-only', entry: bestLegacy.entry };
  if (bestModern!.stamp >= bestLegacy!.stamp) {
    return { kind: 'modern', entry: bestModern!.entry };
  }
  return { kind: 'merged', modernEntry: bestModern!.entry, legacyEntry: bestLegacy!.entry };
}

export function parseCloudiskListEntries(json: Record<string, unknown>): CloudiskEntry[] {
  const rawList = Array.isArray(json.list)
    ? json.list
    : Array.isArray(json.data)
      ? json.data
      : [];
  return rawList
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      ...item,
      id: String(item.id ?? item.objectId ?? ''),
      objectId: String(item.objectId ?? item.id ?? ''),
      crc: String(item.crc ?? ''),
      encryptedId: String(item.encryptedId ?? item.encId ?? ''),
      name: String(item.name ?? ''),
      puid: (item.puid as number | string) ?? '',
    }));
}

export function normalizeBackupDocument(raw: Record<string, unknown>): Record<string, unknown> {
  const settings =
    raw.settings && typeof raw.settings === 'object' && !Array.isArray(raw.settings)
      ? (raw.settings as Record<string, unknown>)
      : {};
  const localData =
    raw.localData && typeof raw.localData === 'object' && !Array.isArray(raw.localData)
      ? (raw.localData as Record<string, unknown>)
      : {};

  return {
    format: String(raw.format ?? 'chilleast-modern'),
    version: typeof raw.version === 'number' ? raw.version : 1,
    exportedAt: String(raw.exportedAt ?? new Date().toISOString()),
    settings,
    localData,
  };
}
