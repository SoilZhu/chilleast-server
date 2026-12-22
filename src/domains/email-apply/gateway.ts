import type { SessionContext } from '../../core/session';
import {
  DEFAULT_ACCOUNT_RULE_HINT,
  DEFAULT_PASSWORD_RULE_HINT,
  EMAIL_APPLY_DEFAULT_ACTION_ID,
  EMAIL_APPLY_DEFAULT_CI_TYPE_ID,
  EMAIL_APPLY_DEFAULT_FORM_ID,
  EMAIL_APPLY_DEFAULT_NODE_ID,
  EMAIL_APPLY_PURPOSE_LOOKUP_TYPE_ID,
  EMAIL_APPLY_SERVICE_CATALOG_ID,
  type EmailApplySubmitResult,
  executeEmailApplyRpcSubmit,
  loadRawEmailApplyFormState,
  parseEmailApplySubmitResult,
  validateEmailAccountPrefix,
  validateEmailApplyInput,
  validateEmailPassword,
} from '../ehall/email-apply';
import { createEhallClient } from '../ehall/gateway';

export {
  DEFAULT_ACCOUNT_RULE_HINT,
  DEFAULT_PASSWORD_RULE_HINT,
  EMAIL_APPLY_DEFAULT_ACTION_ID,
  EMAIL_APPLY_DEFAULT_CI_TYPE_ID,
  EMAIL_APPLY_DEFAULT_FORM_ID,
  EMAIL_APPLY_DEFAULT_NODE_ID,
  EMAIL_APPLY_PURPOSE_LOOKUP_TYPE_ID,
  EMAIL_APPLY_SERVICE_CATALOG_ID,
  type EmailApplySubmitResult,
  parseEmailApplySubmitResult,
  validateEmailAccountPrefix,
  validateEmailPassword,
};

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

const DEFAULT_FALLBACK_PURPOSES: EmailApplyPurpose[] = [
  {
    id: 'de643ed2-6429-11ea-8858-43632a46d9e5',
    name: 'personal',
    displayName: '个人使用',
  },
];

export async function ensureEhallSession(
  session: SessionContext,
  forceRefresh = false,
): Promise<Record<string, unknown>> {
  return createEhallClient(session).ensureSession(forceRefresh);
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

function normalizePurposes(rawPurposes: unknown[], loaded: boolean): EmailApplyPurpose[] {
  if (!loaded) {
    return DEFAULT_FALLBACK_PURPOSES.map((item) => ({ ...item }));
  }
  return rawPurposes
    .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === 'object'))
    .map((e) => ({
      id: String(e.id ?? ''),
      name: String(e.name ?? ''),
      displayName: String(e.display_name ?? e.name ?? ''),
    }));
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
  const raw = await loadRawEmailApplyFormState(session, forceRefresh);
  const userInfo = extractUserInfo(raw.userInfo);

  return {
    hasPermission: raw.hasPermission,
    formId: raw.formId,
    nodeId: raw.nodeId,
    actionId: raw.actionId,
    recordId: raw.recordId,
    recordType: raw.recordType,
    userInfo,
    purposes: normalizePurposes(raw.purposes, raw.purposesLoaded),
    rawDefaults: buildDefaultPayload(raw.recordId, raw.recordType, userInfo),
    accountRuleHint: raw.accountRuleHint,
    passwordRuleHint: raw.passwordRuleHint,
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
  const { prefix, error } = validateEmailApplyInput(options.accountPrefix, options.password);
  if (error) return error;

  const formState = options.formState ?? (await loadEmailApplyFormState(session));
  return executeEmailApplyRpcSubmit(session, {
    formState,
    accountPrefix: prefix,
    password: options.password,
    purposeName: options.purposeName,
  });
}
