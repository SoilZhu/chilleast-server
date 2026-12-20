import { md5Hex } from '../../core/crypto';
import { CampusEndpoints } from '../../core/endpoints';
import { AuthError, CampusError } from '../../core/errors';
import type { SessionContext } from '../../core/session';

export const EMAIL_APPLY_SERVICE_CATALOG_ID = '8431e774-642a-11ea-885f-93c5bc182ae4';
export const EMAIL_APPLY_DEFAULT_FORM_ID = 'a6d21eb7-ddd5-494f-8977-c7f118abae47';
export const EMAIL_APPLY_DEFAULT_NODE_ID = '8a044d55-f878-11ee-a6c7-57c680b603b6';
export const EMAIL_APPLY_DEFAULT_ACTION_ID = '8b019e1e-f878-11ee-a708-f799358612a3';
export const EMAIL_APPLY_DEFAULT_CI_TYPE_ID = '94b0301a-26c2-11ea-b1d3-fb66eaf97871';
export const EMAIL_APPLY_PURPOSE_LOOKUP_TYPE_ID = 'bbde123e-6429-11ea-8853-d33a5fbd0cac';

export const DEFAULT_ACCOUNT_RULE_HINT =
  '①邮箱账号只能由字母、数字、点(.)、减号(-)、下划线(_)组成，账号长度为2-32个字符；\n' +
  '②点(.)、减号(-)、下划线(_)不能放在开头或结尾；\n' +
  '③点(.)、减号(-)、下划线(_)不能连续出现。';

export const DEFAULT_PASSWORD_RULE_HINT =
  '①邮箱密码必须同时包含大写字母、小写字母、数字，密码长度6-32位；\n' +
  '②不得包含3个以上连续相同的字符，不得包含账户名与空格，不得为常见密码或包含常见密码（如123456，888888，666666等）';

export interface EmailApplyPurpose {
  id: string;
  name: string;
  displayName: string;
}

export interface EmailApplyUserInfo {
  userId: string;
  name: string;
  studentId: string;
  departmentId: string;
  departmentName: string;
  mobilePhone: string;
  isStudent: boolean;
  emailDomain: string;
}

export interface EmailApplyFormState {
  hasPermission: boolean;
  formId: string;
  nodeId: string;
  actionId: string;
  recordId: string;
  recordType: string;
  userInfo: EmailApplyUserInfo;
  purposes: EmailApplyPurpose[];
  rawDefaults: Record<string, unknown>;
  accountRuleHint: string;
  passwordRuleHint: string;
}

export interface EmailApplySubmitResult {
  success: boolean;
  message: string;
  isAlreadyApplied: boolean;
  fieldErrors: string[];
}

export function validateEmailAccountPrefix(raw: string): string | null {
  const value = raw.trim();
  if (value.length < 2 || value.length > 32) {
    return '邮箱账号长度须为 2-32 个字符';
  }
  if (!/^[A-Za-z0-9._-]+$/.test(value)) {
    return '仅支持字母、数字、点(.)、减号(-)和下划线(_)';
  }
  if (/^[._-]|[._-]$/.test(value)) {
    return '点(.)、减号(-)和下划线(_)不能放在开头或结尾';
  }
  if (/[._-]{2,}/.test(value)) {
    return '点(.)、减号(-)和下划线(_)不能连续出现';
  }
  return null;
}

export function validateEmailPassword(value: string, accountPrefix = ''): string | null {
  if (value.length < 6 || value.length > 32) {
    return '密码长度须为 6-32 位';
  }
  if (value.includes(' ')) {
    return '密码不能包含空格';
  }
  if (!/[A-Z]/.test(value) || !/[a-z]/.test(value) || !/[0-9]/.test(value)) {
    return '密码须同时包含大写字母、小写字母和数字';
  }
  if (/(.)\1\1/.test(value)) {
    return '不能包含 3 个及以上连续相同的字符';
  }
  const account = accountPrefix.trim().toLowerCase();
  if (account && value.toLowerCase().includes(account)) {
    return '密码不能包含邮箱账号名';
  }
  const commonPatterns = ['123456', '654321', '888888', '666666', '000000', 'password', 'qwerty'];
  const lower = value.toLowerCase();
  for (const pattern of commonPatterns) {
    if (lower.includes(pattern)) {
      return `密码不能包含常见弱口令（如 ${pattern}）`;
    }
  }
  return null;
}

export function parseEmailApplySubmitResult(result: unknown): EmailApplySubmitResult {
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    return {
      success: false,
      message: '提交返回格式异常，请稍后重试',
      isAlreadyApplied: false,
      fieldErrors: [],
    };
  }
  const map = result as Record<string, unknown>;
  if (map.state === true) {
    return {
      success: true,
      message: '电子邮箱申请已提交，请留意办事大厅审核结果',
      isAlreadyApplied: false,
      fieldErrors: [],
    };
  }

  const messages: string[] = [];
  const validate = map.validate;
  if (validate && typeof validate === 'object') {
    const v = validate as Record<string, unknown>;
    for (const key of ['form', 'fields'] as const) {
      const issues = v[key];
      if (Array.isArray(issues)) {
        for (const issue of issues) {
          if (issue && typeof issue === 'object') {
            const rec = issue as Record<string, unknown>;
            const msg = String(rec.message ?? rec.display_name ?? '').trim();
            if (msg) messages.push(msg);
          }
        }
      }
    }
  }

  const joined = messages.length > 0 ? messages.join('\n') : '提交未通过校验，请检查填写内容';
  const alreadyApplied = joined.includes('已有一个企业邮箱') || joined.includes('只能申请一个邮箱');

  return {
    success: false,
    message: joined,
    isAlreadyApplied: alreadyApplied,
    fieldErrors: messages,
  };
}

function computeEhallStamp(body: string, tsMs: number): string {
  const hexTs = tsMs.toString(16);
  const sig = md5Hex(`jsonrpc: ${body}`);
  return `${sig}${hexTs}`;
}

async function ehallRpc(
  session: SessionContext,
  method: string,
  params: unknown[] | null,
  referer?: string,
): Promise<unknown> {
  const ts = Date.now();
  const url = `${CampusEndpoints.ehallRpcUrl}?p=${encodeURIComponent(method)}&t=${ts}`;
  const payloadObj: Record<string, unknown> = {
    jsonrpc: '2.0',
    method,
    id: '1',
  };
  if (params !== null) {
    payloadObj.params = params;
  }
  const payload = JSON.stringify(payloadObj);
  const stamp = computeEhallStamp(payload, ts);

  const res = await session.http.request('POST', url, {
    headers: {
      'Content-Type': 'application/json',
      Accept: '*/*',
      'User-Agent': CampusEndpoints.chaoxingUserAgent,
      Origin: CampusEndpoints.ehallBaseUrl,
      Referer: referer ?? `${CampusEndpoints.ehallBaseUrl}/mobile/index.html`,
      'X-Requested-With': 'XMLHttpRequest',
      'X-User-Lang': 'zh-CN',
      'X-SR-A': stamp,
    },
    body: payload,
  });

  let decoded: unknown;
  try {
    decoded = JSON.parse(res.body);
  } catch {
    throw new CampusError(
      `办事大厅接口返回格式异常（${method}, HTTP ${res.statusCode}）`,
      502,
      'ehall_invalid_json',
    );
  }

  if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) {
    throw new CampusError(
      `办事大厅接口返回格式异常（${method}, HTTP ${res.statusCode}）`,
      502,
      'ehall_invalid_json',
    );
  }
  const map = decoded as Record<string, unknown>;
  if (map.error != null) {
    const errObj = map.error;
    const msg =
      typeof errObj === 'object' && errObj !== null
        ? String((errObj as Record<string, unknown>).message ?? JSON.stringify(errObj))
        : String(errObj);
    throw new CampusError(`办事大厅请求失败：${msg}`, 502, 'ehall_rpc_error');
  }
  return map.result;
}

async function checkAuthenticated(session: SessionContext): Promise<Record<string, unknown> | null> {
  try {
    const result = await ehallRpc(session, '/v2/login/isAuthenticated', null);
    if (result && typeof result === 'object' && !Array.isArray(result)) {
      const rec = result as Record<string, unknown>;
      if (Object.keys(rec).length > 0) return rec;
    }
    return null;
  } catch {
    return null;
  }
}

async function followOAuthAuthorize(session: SessionContext, startUri: URL): Promise<URL> {
  let current = startUri;
  for (let hop = 0; hop < 6; hop++) {
    const res = await session.http.get(current, {
      followRedirects: false,
      headers: {
        'User-Agent': CampusEndpoints.chaoxingUserAgent,
      },
    });
    const loc = res.headers.get('location');
    if (!loc) return current;
    const next = new URL(loc, current);
    if (next.hostname === 'ehall.hunau.edu.cn' && next.searchParams.has('code')) {
      return next;
    }
    current = next;
  }
  return current;
}

export async function ensureEhallSession(
  session: SessionContext,
  forceRefresh = false,
): Promise<Record<string, unknown>> {
  if (!forceRefresh) {
    const existing = await checkAuthenticated(session);
    if (existing) return existing;
  }

  const callbackUri = await followOAuthAuthorize(session, new URL(CampusEndpoints.ehallOAuthUrl));
  const qp = callbackUri.searchParams;
  const code = qp.get('code') ?? '';
  if (!code) {
    throw new AuthError(
      '获取办事大厅登录凭证失败（未返回 OAuth code），请确认学习通登录状态',
      'ehall_oauth_failed',
    );
  }

  const state = qp.get('state') ?? '128516';
  const loginParams = {
    id: 'id',
    code,
    state,
    cb_url: '%23%2Fcommon',
    agent: 'chaoxing',
    params: {
      appId: qp.get('appId') ?? 'b90d1387d9ea42e7bba56450e6eb7087',
      appKey: qp.get('appKey') ?? 'I7JYq0kU87gKgF2b',
      code,
      fidEnc: qp.get('fidEnc') ?? 'a915b52ee0aa18ad',
      formid: qp.get('formid') ?? '',
      mappId: qp.get('mappId') ?? '4311705',
      state,
      uid: qp.get('uid') ?? '22073114',
      useragent: qp.get('useragent') ?? 'chaoxing',
    },
  };

  const result = await ehallRpc(
    session,
    '/v2/mobile/access/userInfo/loginRelax',
    [loginParams],
    callbackUri.toString(),
  );
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    throw new AuthError('办事大厅登录换票失败，返回结果为空', 'ehall_login_failed');
  }
  const rec = result as Record<string, unknown>;
  if (Object.keys(rec).length === 0) {
    throw new AuthError('办事大厅登录换票失败，返回结果为空', 'ehall_login_failed');
  }
  return rec;
}

function extractUserInfo(auth: Record<string, unknown>): EmailApplyUserInfo {
  const userId = String(auth.id ?? '');
  const name = String(auth.display_name ?? auth.name ?? '');
  const studentId = String(auth.account ?? auth.code ?? '');

  let departmentId = '';
  let departmentName = '';
  const dept = auth.department;
  const xy = auth.xy;
  if (dept && typeof dept === 'object' && !Array.isArray(dept)) {
    const d = dept as Record<string, unknown>;
    departmentId = String(d.id ?? '');
    departmentName = String(d.display_name ?? d.name ?? '');
  } else if (typeof dept === 'string') {
    departmentId = dept;
  }
  if (xy && typeof xy === 'object' && !Array.isArray(xy)) {
    const x = xy as Record<string, unknown>;
    if (!departmentId) departmentId = String(x.id ?? '');
    if (!departmentName) departmentName = String(x.display_name ?? x.name ?? '');
  }

  const mobilePhone = String(auth.mobile_phone ?? auth.phone ?? '');
  const userType = auth.user_type;
  const userTypeName =
    userType && typeof userType === 'object'
      ? String((userType as Record<string, unknown>).display_name ?? (userType as Record<string, unknown>).name ?? '')
      : String(userType ?? '');
  const isStudent =
    !userTypeName.includes('教工') && !userTypeName.includes('教师') && !userTypeName.includes('老师');

  return {
    userId,
    name,
    studentId,
    departmentId,
    departmentName,
    mobilePhone,
    isStudent,
    emailDomain: isStudent ? '@stu.hunau.edu.cn' : '@hunau.edu.cn',
  };
}

async function loadPurposes(session: SessionContext): Promise<EmailApplyPurpose[]> {
  try {
    const result = await ehallRpc(session, '/v2/cmdb/meta/lookup/page', [
      {
        orders: [{ name: 'index', type: 'asc' }],
        filter: {
          attribute: {
            and: [
              {
                simple: {
                  name: 'lookup_type',
                  operator: 'eq',
                  value: EMAIL_APPLY_PURPOSE_LOOKUP_TYPE_ID,
                },
              },
            ],
          },
        },
        pageSize: 20,
        pageIndex: 1,
      },
    ]);
    if (result && typeof result === 'object' && Array.isArray((result as Record<string, unknown>).data)) {
      const list = (result as Record<string, unknown>).data as unknown[];
      return list
        .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === 'object'))
        .map((e) => ({
          id: String(e.id ?? ''),
          name: String(e.name ?? ''),
          displayName: String(e.display_name ?? e.name ?? ''),
        }));
    }
  } catch {
    // fall back to default
  }
  return [
    {
      id: 'de643ed2-6429-11ea-8858-43632a46d9e5',
      name: 'personal',
      displayName: '个人使用',
    },
  ];
}

function buildDefaultPayload(
  recordId: string,
  recordType: string,
  userInfo: EmailApplyUserInfo,
): Record<string, unknown> {
  return {
    id: recordId,
    type: recordType,
    source: 'mobile',
    apply_user: userInfo.userId,
    F202003161650260041: null,
    xm: userInfo.name,
    xgh: userInfo.studentId,
    bumen: userInfo.departmentId,
    mobile_phone: userInfo.mobilePhone,
    user_type: null,
    emailtype: null,
    F202003161651410925: null,
    sqyt: 'personal',
    usedepartment: null,
    emailaccount: '',
    hunaueducn: '@hunau.edu.cn',
    stuhunaueducn: '@stu.hunau.edu.cn',
    F202003161800030861: DEFAULT_ACCOUNT_RULE_HINT,
    password: '',
    F202003161653130377: DEFAULT_PASSWORD_RULE_HINT,
    F202008261748270574: null,
    bmld: null,
  };
}

export async function loadEmailApplyFormState(
  session: SessionContext,
  forceRefresh = false,
): Promise<EmailApplyFormState> {
  const authUser = await ensureEhallSession(session, forceRefresh);

  const hasPowerRaw = await ehallRpc(session, '/v2/workorder/serviceitem/card/havePower', [
    EMAIL_APPLY_SERVICE_CATALOG_ID,
  ]);
  const hasPermission = hasPowerRaw === true;

  const nodeRaw = await ehallRpc(session, '/v2/workorder/orderConfig/getNodeByServiceCatalog', [
    EMAIL_APPLY_SERVICE_CATALOG_ID,
  ]);
  const nodeId = typeof nodeRaw === 'string' && nodeRaw ? nodeRaw : EMAIL_APPLY_DEFAULT_NODE_ID;

  const recordId = crypto.randomUUID();
  const formResult = await ehallRpc(session, '/v2/workorder/view/form/getNotRelationOrderForm', [
    EMAIL_APPLY_SERVICE_CATALOG_ID,
    'apply',
    {
      create_user: null,
      id: recordId,
      service_catalog: EMAIL_APPLY_SERVICE_CATALOG_ID,
    },
  ]);

  let formId = EMAIL_APPLY_DEFAULT_FORM_ID;
  let ciTypeId = EMAIL_APPLY_DEFAULT_CI_TYPE_ID;
  if (Array.isArray(formResult) && formResult.length > 0 && formResult[0] && typeof formResult[0] === 'object') {
    const first = formResult[0] as Record<string, unknown>;
    if (typeof first.widgetId === 'string' && first.widgetId) {
      formId = first.widgetId;
    }
    const ciType = first.ci_type;
    if (ciType && typeof ciType === 'object' && typeof (ciType as Record<string, unknown>).id === 'string') {
      ciTypeId = (ciType as Record<string, unknown>).id as string;
    } else if (typeof ciType === 'string' && ciType) {
      ciTypeId = ciType;
    }
  }

  let actionId = EMAIL_APPLY_DEFAULT_ACTION_ID;
  const actionsRaw = await ehallRpc(session, '/v2/workorder/action/list', [nodeId, '']);
  if (Array.isArray(actionsRaw)) {
    for (const item of actionsRaw) {
      if (item && typeof item === 'object') {
        const rec = item as Record<string, unknown>;
        const name = String(rec.display_name ?? rec.name ?? '');
        const id = String(rec.id ?? '');
        if (name === '提交' && id) {
          actionId = id;
          break;
        }
      }
    }
  }

  const purposes = await loadPurposes(session);
  const userInfo = extractUserInfo(authUser);

  return {
    hasPermission,
    formId,
    nodeId,
    actionId,
    recordId,
    recordType: ciTypeId,
    userInfo,
    purposes,
    rawDefaults: buildDefaultPayload(recordId, ciTypeId, userInfo),
    accountRuleHint: DEFAULT_ACCOUNT_RULE_HINT,
    passwordRuleHint: DEFAULT_PASSWORD_RULE_HINT,
  };
}

export async function submitEmailApplication(
  session: SessionContext,
  options: {
    formState?: EmailApplyFormState;
    accountPrefix: string;
    password: string;
    purposeName?: string;
  },
): Promise<EmailApplySubmitResult> {
  const prefix = options.accountPrefix.trim();
  const accountError = validateEmailAccountPrefix(prefix);
  if (accountError) {
    return {
      success: false,
      message: accountError,
      isAlreadyApplied: false,
      fieldErrors: [accountError],
    };
  }
  const pwdError = validateEmailPassword(options.password, prefix);
  if (pwdError) {
    return {
      success: false,
      message: pwdError,
      isAlreadyApplied: false,
      fieldErrors: [pwdError],
    };
  }

  const formState = options.formState ?? (await loadEmailApplyFormState(session));
  const payload: Record<string, unknown> = {
    ...formState.rawDefaults,
    id: formState.recordId,
    type: formState.recordType,
    source: 'mobile',
    sqyt: options.purposeName ?? 'personal',
    emailaccount: prefix,
    password: options.password,
    hunaueducn: '@hunau.edu.cn',
    stuhunaueducn: '@stu.hunau.edu.cn',
    F202003161800030861: formState.accountRuleHint,
    F202003161653130377: formState.passwordRuleHint,
  };

  try {
    await ehallRpc(session, '/v2/workorder/formRule/execute', [
      formState.formId,
      { param: 'sqyt', type: 'fieldChange' },
      { data: payload },
    ]);
  } catch {
    // ignore formRule/execute errors just like core
  }

  const result = await ehallRpc(session, '/v2/workorder/action/executeWithValidate', [
    formState.actionId,
    [
      {
        id: formState.recordId,
        type: formState.recordType,
        node: formState.nodeId,
      },
      payload,
      { service_catalog: EMAIL_APPLY_SERVICE_CATALOG_ID },
    ],
    [formState.formId],
  ]);

  return parseEmailApplySubmitResult(result);
}
