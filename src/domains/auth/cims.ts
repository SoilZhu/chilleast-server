import { parse as parseHtml } from 'node-html-parser';
import { CampusEndpoints } from '../../core/endpoints';
import { AuthError } from '../../core/errors';
import type { PortalIdentity } from '../../core/session';

export function trustedSsoUri(uri: URL, ssoBaseUrl: string = CampusEndpoints.ssoBaseUrl): URL {
  const expectedHost = new URL(ssoBaseUrl).hostname;
  if (
    uri.protocol !== 'https:' ||
    uri.hostname !== expectedHost ||
    (uri.port !== '' && uri.port !== '443') ||
    uri.username !== '' ||
    uri.password !== ''
  ) {
    throw new AuthError('拒绝向非预期 HTTPS 域名发送认证请求', 'untrusted_sso_uri');
  }
  return uri;
}

export function decodeCimsUri(value: string): string {
  const reserved = /%(?:3B|2F|3F|3A|40|26|3D|2B|24|2C|23)/gi;
  let result = '';
  let start = 0;
  for (const match of value.matchAll(reserved)) {
    const idx = match.index ?? 0;
    result += decodeURIComponent(value.slice(start, idx));
    result += match[0];
    start = idx + match[0].length;
  }
  result += decodeURIComponent(value.slice(start));
  return result;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function literalOption(source: string, name: string, defaultValue?: string): string {
  const pattern = new RegExp(
    `(?:^|[,\\n])\\s*${escapeRegExp(name)}\\s*:\\s*((?:"(?:\\\\.|[^"\\\\])*"|'(?:\\\\.|[^'\\\\])*'))\\s*(?=,|$)`,
  );
  const match = pattern.exec(source);
  if (!match?.[1]) {
    if (defaultValue !== undefined && !new RegExp(`\\b${escapeRegExp(name)}\\s*:`).test(source)) {
      return defaultValue;
    }
    throw new AuthError(`无法解析登录页配置：${name}`, 'cims_config_parse_error');
  }

  const literal = match[1];
  const escapes: Record<string, string> = {
    n: '\n',
    r: '\r',
    t: '\t',
    b: '\b',
    f: '\f',
    v: '\u000b',
    '0': '\u0000',
    '\\': '\\',
    '/': '/',
    "'": "'",
    '"': '"',
  };

  let output = '';
  for (let i = 1; i < literal.length - 1; i++) {
    const ch = literal[i]!;
    if (ch !== '\\') {
      output += ch;
      continue;
    }
    const escaped = literal[++i]!;
    if (escaped in escapes) {
      output += escapes[escaped];
    } else if (escaped === 'u' || escaped === 'x') {
      const count = escaped === 'u' ? 4 : 2;
      if (i + count >= literal.length - 1) {
        throw new AuthError(`无法解析登录页配置：${name}`, 'cims_config_parse_error');
      }
      const hex = literal.slice(i + 1, i + count + 1);
      const code = Number.parseInt(hex, 16);
      if (Number.isNaN(code)) {
        throw new AuthError(`无法解析登录页配置：${name}`, 'cims_config_parse_error');
      }
      output += String.fromCharCode(code);
      i += count;
    } else {
      throw new AuthError(`无法解析登录页配置：${name}`, 'cims_config_parse_error');
    }
  }
  return output;
}

export interface CimsBootstrap {
  parentUri: URL;
  postUri: URL;
  iframeUri: URL;
  authBase: URL;
  fields: Array<[string, string]>;
  signatureField: string;
  appSignature: string;
  sign: string;
  appUrl: string;
}

export function parseCimsBootstrap(
  html: string,
  uri: URL,
  ssoBaseUrl: string = CampusEndpoints.ssoBaseUrl,
): CimsBootstrap {
  trustedSsoUri(uri, ssoBaseUrl);
  const doc = parseHtml(html);
  const scripts = doc
    .querySelectorAll('script:not([src])')
    .map((s) => s.text)
    .join('\n');
  const match = /CIMS\.init\s*\(\s*\{([\s\S]*?)\}\s*\)/.exec(scripts);
  if (!match?.[1]) {
    throw new AuthError('未找到 CIMS 登录配置，登录入口可能已变化', 'cims_init_missing');
  }
  const config = match[1];
  if (/\bsubmit_callback\s*:/.test(config)) {
    throw new AuthError('登录页使用了尚未支持的自定义提交回调', 'cims_unsupported_callback');
  }
  if (literalOption(config, 'username', '').length > 0) {
    throw new AuthError('本次登录需要二次认证，请在官方页面完成验证', 'cims_mfa_required');
  }
  const signatures = literalOption(config, 'sig_request').split(':');
  if (signatures.length !== 2 || signatures.some((s) => !s) || signatures[0]!.startsWith('ERR|')) {
    throw new AuthError('服务端未返回有效的初始签名', 'cims_invalid_sig_request');
  }

  const host = literalOption(config, 'host').replace(/\/+$/, '');
  const authBase = trustedSsoUri(new URL(`${host}/`), ssoBaseUrl);
  const postUri = trustedSsoUri(new URL(literalOption(config, 'postaction'), uri), ssoBaseUrl);

  const formId = literalOption(config, 'formid');
  const form = doc.getElementById(formId);
  if (!form || form.tagName.toLowerCase() !== 'form') {
    throw new AuthError('未找到 CAS 登录表单', 'cas_form_missing');
  }

  const fields: Array<[string, string]> = [];
  for (const input of form.querySelectorAll('input')) {
    const name = input.getAttribute('name') ?? '';
    const type = (input.getAttribute('type') ?? '').toLowerCase();
    const disabled = input.hasAttribute('disabled');
    if (name && type === 'hidden' && !disabled) {
      fields.push([name, input.getAttribute('value') ?? '']);
    }
  }
  if (!fields.some(([k, v]) => k === 'execution' && v.length > 0)) {
    throw new AuthError('CAS 登录表单缺少 execution', 'cas_execution_missing');
  }

  const iframeUri = new URL('login.html', authBase);
  iframeUri.searchParams.set('view', 'frame');
  iframeUri.searchParams.set('type', '0');
  iframeUri.searchParams.set('sign', signatures[0]!);
  iframeUri.searchParams.set('parent', uri.toString());
  iframeUri.searchParams.set('version', literalOption(config, 'version', 'v2'));
  iframeUri.searchParams.set('email', literalOption(config, 'email', ''));
  iframeUri.searchParams.set('reAuthError', literalOption(config, 'reAuthError', ''));

  const rawQuery: Record<string, string> = {};
  for (const pair of iframeUri.search.replace(/^\?/, '').split('&')) {
    const [k, v = ''] = pair.split('=');
    if (k) {
      rawQuery[k] = v ? decodeCimsUri(v) : 'true';
    }
  }
  const parent = decodeURIComponent(rawQuery['parent'] ?? '');
  const serviceIndex = parent.indexOf('service=');

  return {
    parentUri: uri,
    postUri,
    iframeUri,
    authBase,
    fields,
    signatureField: literalOption(config, 'postArgument', 'sig_response'),
    appSignature: signatures[1]!,
    sign: rawQuery['sign'] ?? '',
    appUrl: serviceIndex < 0 ? '' : parent.slice(serviceIndex + 8),
  };
}

export function parsePortalIdentity(html: string): PortalIdentity | null {
  const doc = parseHtml(html);
  if (doc.querySelector('input[type="password"]')) return null;
  const containers = doc.querySelectorAll('div.infoTxt');
  if (containers.length !== 1) return null;
  const info = containers[0]!;
  const realName = info.querySelector('em')?.text.trim() ?? '';
  const account = /(?:学工号|学号|工号)\s*[：:]\s*([A-Za-z0-9._@-]+)/.exec(info.text)?.[1];
  if (!realName || !account) return null;
  return { username: account, realName };
}
