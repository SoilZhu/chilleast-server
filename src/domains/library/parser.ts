import { parse as parseHtml } from 'node-html-parser';
import { md5Hex } from '../../core/crypto';
import { CampusError } from '../../core/errors';

// ============================================================================
// Seat Reservation Parser
// ============================================================================

export function parseLibraryResponseMap(raw: unknown, defaultError = '获取数据失败'): Record<string, unknown> {
  if (raw == null) throw new CampusError(defaultError, 502, 'upstream_changed');
  let map: Record<string, unknown> | null = null;
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    map = raw as Record<string, unknown>;
  } else if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          map = parsed as Record<string, unknown>;
        }
      } catch {
        // ignore
      }
    }
    if (!map) {
      if (trimmed.includes('<html') || trimmed.includes('<!DOCTYPE html>')) {
        throw new CampusError('登录会话已过期，请尝试重新登录', 401, 'unauthorized');
      }
      throw new CampusError(`${defaultError}: ${trimmed}`, 502, 'upstream_changed');
    }
  } else {
    throw new CampusError(defaultError, 502, 'upstream_changed');
  }

  if (map.success !== true) {
    const msg = String(map.msg ?? map.message ?? defaultError);
    throw new CampusError(msg, 400, 'library_error');
  }
  return map;
}

export function extractSubmitEncFromHtml(html: string): string | null {
  const m1 = /id="submit_enc"[^>]*?value="(.*?)"/.exec(html);
  if (m1?.[1]) return m1[1];
  const m2 = /value="(.*?)"[^>]*?id="submit_enc"/.exec(html);
  if (m2?.[1]) return m2[1];
  return null;
}

export function buildReserveSignatureRaw(params: Record<string, unknown>, submitEnc: string): string {
  const sortedKeys = Object.keys(params).sort();
  return sortedKeys.map((k) => `[${k}=${params[k] ?? ''}]`).join('') + `[${submitEnc}]`;
}

export function generateSeatEnc(params: Record<string, unknown>, submitEnc: string): string {
  return md5Hex(buildReserveSignatureRaw(params, submitEnc));
}

export function parseUsedSeats(resData: Record<string, unknown>): string[] {
  const used: string[] = [];
  const list = Array.isArray(resData.seatReserves) ? resData.seatReserves : [];
  for (const item of list) {
    if (typeof item === 'string') {
      if (!used.includes(item)) used.push(item);
    } else if (item && typeof item === 'object' && 'seatNum' in item && item.seatNum != null) {
      const s = String(item.seatNum);
      if (!used.includes(s)) used.push(s);
    }
  }
  return used;
}

export function parseLevelNames(resData: Record<string, unknown>, type: number): string[] {
  const levels = Array.isArray(resData.levels) ? resData.levels : [];
  const key = type === 0 ? 'firstLevelName' : type === 1 ? 'secondLevelName' : 'thirdLevelName';
  const result: string[] = [];
  for (const item of levels) {
    if (item && typeof item === 'object' && key in item && (item as Record<string, unknown>)[key] != null) {
      const val = String((item as Record<string, unknown>)[key]).trim();
      if (val && !result.includes(val)) result.push(val);
    }
  }
  return result;
}

export function normalizeSeatNum(seatNum: string): string {
  const value = seatNum.trim();
  const parsed = Number.parseInt(value, 10);
  return Number.isNaN(parsed) || String(parsed) !== value.replace(/^0+/, '') ? value : String(parsed);
}

// ============================================================================
// OPAC Book Search Parser
// ============================================================================

export interface LibraryBook {
  detailParam: string;
  mainKey: string;
  title: string;
  author: string;
  callNumber: string;
  isbn: string;
  publisher: string;
  publishYear: string;
  rawInfo: string;
}

export interface LibraryBookHolding {
  barcode: string;
  volume: string;
  accessionNo: string;
  copyType: string;
  status: string;
  price: string;
  holdingUnit: string;
  location: string;
  notes: string;
}

export interface LibraryBookDetail {
  title: string;
  author: string;
  callNumber: string;
  subject: string;
  isbn: string;
  price: string;
  publishInfo: string;
  physicalDesc: string;
  series: string;
  summary: string;
  additionalInfo: string[];
  holdings: LibraryBookHolding[];
  catalogItems: Array<{ key: string; value: string }>;
  totalCount: number;
  availableCount: number;
}

function isIsbn(s: string): boolean {
  const cleaned = s.replace(/[\s-]/g, '');
  return cleaned.length >= 8 && /^\d+([0-9Xx])?$/.test(cleaned);
}

function isCallNumber(s: string): boolean {
  if (isIsbn(s)) return false;
  if (s.includes('/')) return true;
  return /^[A-Za-z0-9]+[.\-=][A-Za-z0-9]/.test(s);
}

function isPublisher(s: string): boolean {
  if (
    s.includes('出版社') ||
    s.includes('书局') ||
    s.includes('书店') ||
    s.includes('公司') ||
    s.includes('编辑部') ||
    s.includes('音像') ||
    s.includes('出版')
  ) {
    return true;
  }
  return (s.includes(':') || s.includes('：')) && !s.startsWith('http');
}

function isDocType(s: string): boolean {
  return new Set(['M', 'B', 'C', 'J', 'D', 'R', 'S', 'P']).has(s.trim().toUpperCase());
}

function isLanguage(s: string): boolean {
  return new Set(['chi', 'eng', 'chi eng', 'eng chi', 'fre', 'ger', 'jpn', 'rus', 'und']).has(
    s.trim().toLowerCase(),
  );
}

function isYear(s: string): boolean {
  if (isIsbn(s)) return false;
  return /(19\d\d|20\d\d)(\.\d+)?/.test(s);
}

export function parseBookSearchHtml(html: string): {
  totalCount: number;
  totalPages: number;
  books: LibraryBook[];
} {
  const doc = parseHtml(html);

  let totalCount = 0;
  const numEl = doc.querySelector('.num h1') ?? doc.querySelector('.num');
  if (numEl) {
    const m = /共\s*(\d+)\s*条/.exec(numEl.text);
    if (m?.[1]) totalCount = Number.parseInt(m[1], 10) || 0;
  }
  if (totalCount === 0) {
    const bodyText = doc.querySelector('body')?.text ?? doc.text;
    const m = /共\s*(\d+)\s*条搜索结果/.exec(bodyText);
    if (m?.[1]) totalCount = Number.parseInt(m[1], 10) || 0;
  }

  let totalPages = 0;
  for (const opt of doc.querySelectorAll('#pagenum option')) {
    const m = /\d+\s*\/\s*(\d+)/.exec(opt.text.trim());
    if (m?.[1]) {
      const p = Number.parseInt(m[1], 10);
      if (p > 0) {
        totalPages = p;
        break;
      }
    }
  }
  if (totalPages === 0 && totalCount > 0) {
    totalPages = Math.ceil(totalCount / 20);
  }

  const books: LibraryBook[] = [];
  for (const li of doc.querySelectorAll('.list ul li')) {
    const detailParam = li.querySelector('input[name="detailParam"]')?.getAttribute('value') ?? '';
    if (!detailParam) continue;
    const mainKey = li.querySelector('input[name="mainKey"]')?.getAttribute('value') ?? '';
    let title = li.querySelector('input[name="title"]')?.getAttribute('value') ?? '';
    const titleSpan = li.querySelector('.title span') ?? li.querySelector('.title');
    if (titleSpan && titleSpan.text.trim()) {
      title = titleSpan.text.trim();
    }

    const pMap: Record<string, string> = {};
    const pValues: string[] = [];
    for (const p of li.querySelectorAll('.detail p')) {
      const text = p.text.trim();
      if (text.includes('：')) {
        const [k = '', ...rest] = text.split('：');
        const v = rest.join('：').trim();
        pMap[k.trim()] = v;
        if (k.trim() !== '信息' && v) pValues.push(v);
      } else if (text.includes(':')) {
        const [k = '', ...rest] = text.split(':');
        const v = rest.join(':').trim();
        pMap[k.trim()] = v;
        if (k.trim() !== '信息' && v) pValues.push(v);
      }
    }

    let author = '';
    let callNumber = '';
    let publisher = '';
    let isbn = '';
    let publishYear = '';
    let rawInfo = '';

    if ('信息' in pMap) {
      rawInfo = pMap['信息']!;
      const tokens = rawInfo.split(/\s+/);
      for (const token of tokens) {
        if (isPublisher(token) && !publisher) publisher = token;
        else if (isYear(token) && !publishYear) publishYear = token;
        else if (isCallNumber(token) && !callNumber) callNumber = token;
        else if (isIsbn(token) && !isbn) isbn = token;
      }
      if (tokens.length >= 3) author = tokens[2]!;
      if (!callNumber && isCallNumber(pMap['ISBN'] ?? '')) callNumber = pMap['ISBN']!;
      if (!isbn && isIsbn(pMap['出版时间'] ?? '')) isbn = pMap['出版时间']!;
    } else {
      const inputPublisher = li.querySelector('input[name="publisher"]')?.getAttribute('value') ?? '';
      const inputAuthor = li.querySelector('input[name="author"]')?.getAttribute('value') ?? '';
      const pAuthor = pMap['作者'] ?? '';
      if (pAuthor && !isCallNumber(pAuthor) && !isIsbn(pAuthor) && !isPublisher(pAuthor)) {
        author = pAuthor;
      } else if (
        inputAuthor &&
        !isCallNumber(inputAuthor) &&
        !isIsbn(inputAuthor) &&
        !isPublisher(inputAuthor)
      ) {
        author = inputAuthor;
      }

      const candidates = [...pValues, ...(inputPublisher ? [inputPublisher] : [])];
      for (const cand of candidates) {
        if (!cand || isDocType(cand) || isLanguage(cand)) continue;
        if (!callNumber && isCallNumber(cand)) callNumber = cand;
        else if (!publisher && isPublisher(cand)) publisher = cand;
        else if (!isbn && isIsbn(cand)) isbn = cand;
        else if (!publishYear && isYear(cand)) publishYear = cand;
      }
    }

    books.push({
      detailParam,
      mainKey,
      title,
      author,
      callNumber,
      isbn,
      publisher,
      publishYear,
      rawInfo,
    });
  }

  return { totalCount, totalPages, books };
}

export function parseBookDetailHtml(html: string): LibraryBookDetail {
  const doc = parseHtml(html);
  let title =
    doc.querySelector('header .tit h1')?.text.trim() ??
    doc.querySelector('title')?.text.trim() ??
    '';
  if (title.includes(' / ')) title = title.split(' / ')[0]!.trim();

  let author = '';
  let callNumber = '';
  let subject = '';
  let isbn = '';
  let price = '';
  let publishInfo = '';
  let physicalDesc = '';
  let series = '';
  let summary = '';
  const additionalInfo: string[] = [];
  const catalogItems: Array<{ key: string; value: string }> = [];

  for (const p of doc.querySelectorAll('.catalog p')) {
    const text = p.text.trim();
    if (!text) continue;
    const colonIdx = text.search(/[:：]/);
    const key = colonIdx !== -1 ? text.slice(0, colonIdx).trim() : '';
    const val = colonIdx !== -1 ? text.slice(colonIdx + 1).trim() : text;
    if (key && val) catalogItems.push({ key, value: val });

    if (key.includes('题名/责任者') || key === '题名') {
      if (val.includes(' / ')) {
        const [t = '', a = ''] = val.split(' / ');
        if (!title) title = t.trim();
        author = a.trim();
      } else if (val.includes('/')) {
        const [t = '', a = ''] = val.split('/');
        if (!title) title = t.trim();
        author = a.trim();
      } else if (!author) {
        author = val;
      }
    } else if (key.includes('主题词/索书号') || key.includes('索书号')) {
      if (val.includes(' / ')) {
        const [s = '', c = ''] = val.split(' / ');
        subject = s.trim();
        callNumber = c.trim();
      } else if (val.startsWith('/')) {
        callNumber = val.replace(/^\s*\/\s*/, '').trim();
      } else {
        callNumber = val;
      }
    } else if (key.includes('ISBN号/定价') || key.includes('ISBN')) {
      if (val.includes(' / ')) {
        const [i = '', pr = ''] = val.split(' / ');
        isbn = i.trim();
        price = pr.trim();
      } else {
        isbn = val;
      }
      if (isbn === '7-' || isbn === '/' || isbn === '-') isbn = '';
      if (price === '0元' || price === '0.00元' || price === '/') price = '';
    } else if (key.includes('出版项')) {
      publishInfo = val;
    } else if (key.includes('载体形态') || key.includes('形态')) {
      physicalDesc = val;
    } else if (key.includes('丛编项') || key.includes('丛书')) {
      series = val;
    } else if (key.includes('文摘题要') || key.includes('简介') || key.includes('摘要')) {
      summary = val;
    } else {
      additionalInfo.push(text);
    }
  }

  const holdings: LibraryBookHolding[] = [];
  for (const table of doc.querySelectorAll('.tableLib .tableCon table')) {
    const h: LibraryBookHolding = {
      barcode: '',
      volume: '',
      accessionNo: '',
      copyType: '',
      status: '',
      price: '',
      holdingUnit: '',
      location: '',
      notes: '',
    };
    for (const tr of table.querySelectorAll('tr')) {
      const th = tr.querySelector('th')?.text.trim() ?? '';
      const td = tr.querySelector('td')?.text.trim() ?? '';
      if (th === '条码号') h.barcode = td;
      else if (th === '卷册号') h.volume = td;
      else if (th === '登录号') h.accessionNo = td;
      else if (th === '单册类型') h.copyType = td;
      else if (th === '状态') h.status = td;
      else if (th === '单价') h.price = td;
      else if (th === '馆藏单位') h.holdingUnit = td;
      else if (th === '典藏地') h.location = td;
      else if (th === '拒借' || th === '备注') h.notes = td;
    }
    if (h.barcode === '馆藏单位' || h.copyType === '到书时间' || h.location === '预约时间') {
      continue;
    }
    if (h.barcode || h.location || h.status) holdings.push(h);
  }

  const availableCount = holdings.filter((h) => h.status.includes('在库') || h.status.includes('可借')).length;

  return {
    title,
    author,
    callNumber,
    subject,
    isbn,
    price,
    publishInfo,
    physicalDesc,
    series,
    summary,
    additionalInfo,
    holdings,
    catalogItems,
    totalCount: holdings.length,
    availableCount,
  };
}
