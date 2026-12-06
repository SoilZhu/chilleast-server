export interface LeaveRecord {
  id: string;
  typeName: string;
  startTime: string;
  endTime: string;
  days: number;
  hours: number;
  reason: string;
  auditStatus: string;
  auditStatusName: string;
  auditResultName: string;
  hasFile: boolean;
  statusLabel: string;
  canDelete: boolean;
}

export function parseLeaveRecordsJson(raw: Record<string, unknown>): LeaveRecord[] {
  const list = Array.isArray(raw.aaData)
    ? raw.aaData
    : Array.isArray(raw.data)
      ? raw.data
      : Array.isArray(raw.rows)
        ? raw.rows
        : [];
  return list
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => {
      const auditStatus = String(item.SHZT ?? item.auditStatus ?? '');
      const auditStatusName = String(item.SHZTMC ?? item.auditStatusName ?? '');
      const auditResultName = String(item.SHJGMC ?? item.auditResultName ?? '');
      const statusLabel = auditResultName
        ? `${auditStatusName}·${auditResultName}`
        : auditStatusName;
      const hasFileRaw = item.HAS_FILE ?? item.FJ ?? item.hasFile;
      return {
        id: String(item.ID ?? item.SQID ?? item.id ?? ''),
        typeName: String(item.LXMC ?? item.QJLXMC ?? item.typeName ?? ''),
        startTime: String(item.KSSJ ?? item.QJKSSJ ?? item.startTime ?? ''),
        endTime: String(item.JSSJ ?? item.QJJSSJ ?? item.endTime ?? ''),
        days: Number(item.TS ?? item.QJTS ?? item.days ?? 0) || 0,
        hours: Number(item.HOUR ?? item.QJXS ?? item.hours ?? 0) || 0,
        reason: String(item.QJSY ?? item.reason ?? ''),
        auditStatus,
        auditStatusName,
        auditResultName,
        hasFile: hasFileRaw === true || hasFileRaw === '1' || hasFileRaw === 1,
        statusLabel,
        canDelete: auditStatus === '0',
      };
    });
}
