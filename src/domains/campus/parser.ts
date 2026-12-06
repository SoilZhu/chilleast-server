// ============================================================================
// Campus Card Parser (fin-serv.hunau.edu.cn)
// ============================================================================

export interface CampusCardInfo {
  name: string;
  idserial: string;
  balance: string;
  openid: string | null;
}

export interface PaymentCodeHtmlResult {
  qrBase64: string | null;
  paycode: string | null;
  infoText: string | null;
}

export function extractOpenId(body: string, finalUri: URL): string | null {
  const fromQuery = finalUri.searchParams.get('openid');
  if (fromQuery) return fromQuery;
  const m1 = /openHomePage\?openid=([A-Za-z0-9]+)/.exec(body);
  if (m1?.[1]) return m1[1];
  const m2 = /openid["'=:\s]+([A-Fa-f0-9]{32,})/.exec(`${body} ${finalUri.toString()}`);
  if (m2?.[1]) return m2[1];
  return null;
}

export function isCampusCardErrorHtml(html: string, finalUri?: URL, requiredMarker?: string): boolean {
  const landedError = finalUri ? finalUri.pathname.includes('errorPage') : false;
  const resourceLimited = html.includes('资源受限') || html.includes('页面丢失');
  const isCasLogin =
    (html.includes('cas/login') || html.includes('统一身份认证')) &&
    (!requiredMarker || !html.includes(requiredMarker));
  return landedError || resourceLimited || isCasLogin;
}

export function parsePaymentCodeHtml(html: string): PaymentCodeHtmlResult {
  const qrMatch = /id="qrcode"[\s\S]*?src="data:image\/png;base64,([\s\S]*?)"/.exec(html);
  const qrBase64 = qrMatch?.[1]?.replace(/[\r\n]/g, '').trim() || null;

  const codeMatch = /id="code"\s+value="(.*?)"/.exec(html);
  const paycode = codeMatch?.[1] || null;

  const infoMatch = /<p class="bdb">(.*?)<\/p>/.exec(html);
  const infoText = infoMatch?.[1] ?? null;

  return { qrBase64, paycode, infoText };
}

export function parseCampusCardInfoText(infoText: string, openid: string | null = null): CampusCardInfo | null {
  const m = /([^：:\s]+)[：:]([0-9]+).*?余额[：:]([0-9.]+)/.exec(infoText);
  if (!m?.[1] || !m[2] || !m[3]) return null;
  return {
    name: m[1].trim(),
    idserial: m[2].trim(),
    balance: m[3].trim(),
    openid,
  };
}

export function deepScanCampusCardInfo(
  html: string,
  openid: string | null = null,
  fallbackBalance?: string,
): CampusCardInfo | null {
  const nameMatch =
    /id="username"\s+value="([^"]+)"/.exec(html) ?? /name="username"\s+value="([^"]+)"/.exec(html);
  const idMatch =
    /id="idserial"\s+value="([^"]+)"/.exec(html) ?? /name="idserial"\s+value="([^"]+)"/.exec(html);
  const balanceMatch =
    /余额(?:<\/?[^>]+>|[：:\s])*([0-9]+\.[0-9]+)/.exec(html) ?? /([0-9]+\.[0-9]+)元/.exec(html);

  if (!nameMatch?.[1] || !idMatch?.[1]) return null;
  return {
    name: nameMatch[1].trim(),
    idserial: idMatch[1].trim(),
    balance: balanceMatch?.[1] ?? fallbackBalance ?? '0.00',
    openid,
  };
}

// ============================================================================
// Dormitory Parser (gy.hunau.edu.cn)
// ============================================================================

export interface DormitoryField {
  code: string;
  label: string;
  value: string;
}

export interface DormitoryInfo {
  isAssigned: boolean;
  building: string | null;
  unit: string | null;
  floor: string | null;
  room: string | null;
  bed: string | null;
  academicYear: string | null;
  termCode: string | null;
  termName: string | null;
  fields: DormitoryField[];
}

export function isBedHtmlValid(statusCode: number, content: string): boolean {
  if (statusCode !== 200) return false;
  return (
    content.includes('我的床位') ||
    content.includes('createRow') ||
    content.includes('SFSchCalendar') ||
    content.includes('wyDorm')
  );
}

export function parseDormitoryHtml(html: string): DormitoryInfo {
  const withoutBlockComments = html.replace(/\/\*[\s\S]*?\*\//g, '');
  const cleanText = withoutBlockComments
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n');

  const academicYear = /SFSchCalendar\.curXn\s*=\s*["']([^"']*)["']/.exec(cleanText)?.[1]?.trim() ?? null;
  const termCode = /SFSchCalendar\.curXq\s*=\s*["']([^"']*)["']/.exec(cleanText)?.[1]?.trim() ?? null;
  const termName = /SFSchCalendar\.curXqMc\s*=\s*["']([^"']*)["']/.exec(cleanText)?.[1]?.trim() ?? null;
  const bedVar = /var\s+ch\s*=\s*["']([^"']*)["']/.exec(cleanText)?.[1]?.trim() ?? '';

  const rowRegex =
    /view\.createRow\s*\(\s*["']([^"']*)["']\s*,\s*["']([^"']*)["']\s*,\s*["']([^"']*)["']\s*\)/g;
  const fields: DormitoryField[] = [];
  let building: string | null = null;
  let unit: string | null = null;
  let floor: string | null = null;
  let room: string | null = null;
  let bed: string | null = null;

  for (const m of cleanText.matchAll(rowRegex)) {
    const code = m[1]?.trim() ?? '';
    const label = m[2]?.trim() ?? '';
    const value = m[3]?.trim() ?? '';
    fields.push({ code, label, value });
    if (code === 'ssl') building = value || null;
    else if (code === 'dy') unit = value || null;
    else if (code === 'lc') floor = value || null;
    else if (code === 'fj') room = value || null;
    else if (code === 'ch') bed = value || null;
  }

  if (!bed && bedVar) bed = bedVar;

  const isAssigned = Boolean(
    (bed && bed !== '未安排床位' && building && !building.includes('未安排')) || (room && building),
  );

  return {
    isAssigned,
    building,
    unit,
    floor,
    room,
    bed,
    academicYear,
    termCode,
    termName,
    fields,
  };
}
