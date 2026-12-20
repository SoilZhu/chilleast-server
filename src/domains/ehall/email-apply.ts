import { EhallRpcClient } from '../../core/ehall-rpc';
import type { SessionContext } from '../../core/session';
import { createEhallClient } from './gateway';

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

export interface EmailApplySubmitResult {
  success: boolean;
  message: string;
  isAlreadyApplied: boolean;
  fieldErrors: string[];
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
  if (validate && typeof validate === 'object' && !Array.isArray(validate)) {
    const v = validate as Record<string, unknown>;
    for (const key of ['form', 'fields']) {
      const issues = v[key];
      if (Array.isArray(issues)) {
        for (const issue of issues) {
          if (issue && typeof issue === 'object') {
            const obj = issue as Record<string, unknown>;
            const msg = String(obj.message ?? obj.display_name ?? '').trim();
            if (msg) messages.push(msg);
          }
        }
      }
    }
  }

  const joined = messages.length > 0 ? messages.join('\n') : '提交未通过校验，请检查填写内容';
  const isAlreadyApplied =
    joined.includes('已有一个企业邮箱') || joined.includes('只能申请一个邮箱');

  return {
    success: false,
    message: joined,
    isAlreadyApplied,
    fieldErrors: messages,
  };
}

export async function loadEmailApplyFormState(
  session: SessionContext,
  forceRefresh = false,
): Promise<Record<string, unknown>> {
  const client = createEhallClient(session);
  const authUser = await client.ensureSession(forceRefresh);

  const hasPowerRaw = await client.rpc('/v2/workorder/serviceitem/card/havePower', [
    EMAIL_APPLY_SERVICE_CATALOG_ID,
  ]);
  const nodeRaw = await client.rpc('/v2/workorder/orderConfig/getNodeByServiceCatalog', [
    EMAIL_APPLY_SERVICE_CATALOG_ID,
  ]);
  const nodeId = typeof nodeRaw === 'string' && nodeRaw ? nodeRaw : EMAIL_APPLY_DEFAULT_NODE_ID;
  const recordId = EhallRpcClient.generateUuidV4();

  const formResult = await client.rpc('/v2/workorder/view/form/getNotRelationOrderForm', [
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
    if (typeof first.widgetId === 'string' && first.widgetId) formId = first.widgetId;
    const ciType = first.ci_type;
    if (ciType && typeof ciType === 'object' && typeof (ciType as Record<string, unknown>).id === 'string') {
      ciTypeId = String((ciType as Record<string, unknown>).id);
    } else if (typeof ciType === 'string' && ciType) {
      ciTypeId = ciType;
    }
  }

  let actionId = EMAIL_APPLY_DEFAULT_ACTION_ID;
  const actionsRaw = await client.rpc('/v2/workorder/action/list', [nodeId, '']);
  if (Array.isArray(actionsRaw)) {
    for (const item of actionsRaw) {
      if (item && typeof item === 'object') {
        const obj = item as Record<string, unknown>;
        const name = String(obj.display_name ?? obj.name ?? '');
        const id = String(obj.id ?? '');
        if (name === '提交' && id) {
          actionId = id;
          break;
        }
      }
    }
  }

  let purposes: unknown[] = [];
  try {
    const lookupRes = await client.rpc('/v2/cmdb/meta/lookup/page', [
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
    if (lookupRes && typeof lookupRes === 'object') {
      const list = (lookupRes as Record<string, unknown>).data;
      if (Array.isArray(list)) purposes = list;
    }
  } catch {
    purposes = [];
  }

  return {
    hasPermission: hasPowerRaw === true,
    formId,
    nodeId,
    actionId,
    recordId,
    recordType: ciTypeId,
    userInfo: authUser,
    purposes,
    accountRuleHint: DEFAULT_ACCOUNT_RULE_HINT,
    passwordRuleHint: DEFAULT_PASSWORD_RULE_HINT,
  };
}

export async function submitEmailApply(
  session: SessionContext,
  input: {
    formState: Record<string, unknown>;
    accountPrefix: string;
    password: string;
    purposeName?: string;
  },
): Promise<EmailApplySubmitResult> {
  const prefix = input.accountPrefix.trim();
  const accountError = validateEmailAccountPrefix(prefix);
  if (accountError) {
    return { success: false, message: accountError, isAlreadyApplied: false, fieldErrors: [accountError] };
  }
  const pwdError = validateEmailPassword(input.password, prefix);
  if (pwdError) {
    return { success: false, message: pwdError, isAlreadyApplied: false, fieldErrors: [pwdError] };
  }

  const client = createEhallClient(session);
  const fs = input.formState;
  const recordId = String(fs.recordId ?? EhallRpcClient.generateUuidV4());
  const recordType = String(fs.recordType ?? EMAIL_APPLY_DEFAULT_CI_TYPE_ID);
  const nodeId = String(fs.nodeId ?? EMAIL_APPLY_DEFAULT_NODE_ID);
  const formId = String(fs.formId ?? EMAIL_APPLY_DEFAULT_FORM_ID);
  const actionId = String(fs.actionId ?? EMAIL_APPLY_DEFAULT_ACTION_ID);

  const payload: Record<string, unknown> = {
    ...(fs.rawDefaults && typeof fs.rawDefaults === 'object'
      ? (fs.rawDefaults as Record<string, unknown>)
      : {}),
    id: recordId,
    type: recordType,
    source: 'mobile',
    sqyt: input.purposeName ?? 'personal',
    emailaccount: prefix,
    password: input.password,
    hunaueducn: '@hunau.edu.cn',
    stuhunaueducn: '@stu.hunau.edu.cn',
    F202003161800030861: String(fs.accountRuleHint ?? DEFAULT_ACCOUNT_RULE_HINT),
    F202003161653130377: String(fs.passwordRuleHint ?? DEFAULT_PASSWORD_RULE_HINT),
  };

  try {
    await client.rpc('/v2/workorder/formRule/execute', [
      formId,
      { param: 'sqyt', type: 'fieldChange' },
      { data: payload },
    ]);
  } catch {
    // Non-fatal
  }

  const result = await client.rpc('/v2/workorder/action/executeWithValidate', [
    actionId,
    [
      { id: recordId, type: recordType, node: nodeId },
      payload,
      { service_catalog: EMAIL_APPLY_SERVICE_CATALOG_ID },
    ],
    [formId],
  ]);

  return parseEmailApplySubmitResult(result);
}
