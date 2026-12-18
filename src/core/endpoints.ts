export const CampusEndpoints = {
  // SSO & Portal
  ssoBaseUrl: 'https://sso.hunau.edu.cn',
  ssoLoginUrl: 'https://sso.hunau.edu.cn/cas/login',
  ssoMainPage: 'https://sso.hunau.edu.cn/portal/main.html',
  ssoUserInfoUrl: 'https://sso.hunau.edu.cn/portal/user/fetchCurrentUserInfo',
  ssoPortalCasLoginUrl: 'https://sso.hunau.edu.cn/portal/auth/casLogin',

  webvpnBaseUrl: 'https://webvpn.hunau.edu.cn',
  webvpnLoginUrl: 'https://webvpn.hunau.edu.cn/login?cas_login=true',

  portalBaseUrl: 'https://portal.hunau.edu.cn',
  portalLoginUrl: 'https://portal.hunau.edu.cn/login',
  portalIndexUrl: 'https://portal.hunau.edu.cn/index',
  portalWorkspaceUrl: 'https://portal.hunau.edu.cn/fusion/workspace',

  // Chaoxing Passport
  chaoxingPassportHost: 'passport2.chaoxing.com',
  chaoxingPassportApiHost: 'passport2-api.chaoxing.com',
  chaoxingAuthBaseUrl: 'https://auth.chaoxing.com',

  // Subsystems
  xgxtBaseUrl: 'https://xgxt.hunau.edu.cn',
  xgxtCasUrl: 'https://xgxt.hunau.edu.cn/cas',
  xgxtWapUrl: 'https://xgxt.hunau.edu.cn/wap/main/welcome',

  repairsBaseUrl: 'https://bxpt.hunau.edu.cn',
  // CAS service whitelist requires http://; defaultUpgradeInsecureHosts upgrades the ticket hop to https://.
  repairsCasUrl: 'http://bxpt.hunau.edu.cn/relax/sso/cas/login',
  repairsIndexUrl: 'https://bxpt.hunau.edu.cn/relax/mobile/index.html',

  ydjwxtBaseUrl: 'https://ydjwxt.hunau.edu.cn',
  ydjwxtOAuthUrl:
    'https://auth.chaoxing.com/connect/oauth2/authorize?appid=ccf57937af7e40dcbdef0523e05e5ddd&redirect_uri=https%3A%2F%2Fydjwxt.hunau.edu.cn%2Fnjwhd%2Flogin%2Foauth2%3FappId%3Dccf57937af7e40dcbdef0523e05e5ddd%26appKey%3D1D13d6neUcz6c20f%26uid%3D22073114%26fidEnc%3Da915b52ee0aa18ad%26mappId%3D6127153%26formid%3D&response_type=code&scope=snsapi_base&state=128516',

  finServBaseUrl: 'https://fin-serv.hunau.edu.cn',
  sunBaseUrl: 'https://sun.hunau.edu.cn',
  dormitoryBaseUrl: 'https://gy.hunau.edu.cn',

  // Ehall (One-Stop Service Hall)
  ehallBaseUrl: 'https://ehall.hunau.edu.cn',
  ehallRpcUrl: 'https://ehall.hunau.edu.cn/mobile/rpc',
  ehallOAuthUrl:
    'https://auth.chaoxing.com/connect/oauth2/authorize?appid=b90d1387d9ea42e7bba56450e6eb7087&redirect_uri=https%3A%2F%2Fehall.hunau.edu.cn%2Fmobile%2Findex.html%3Fuseragent%3Dchaoxing%26appId%3Db90d1387d9ea42e7bba56450e6eb7087%26appKey%3DI7JYq0kU87gKgF2b%26uid%3D22073114%26fidEnc%3Da915b52ee0aa18ad%26mappId%3D4311705%26formid%3D&response_type=code&scope=snsapi_base&state=128516',

  // Campus DeepSeek (Dify Web App; direct URL with auto WebVPN fallback)
  deepseekBaseUrl: 'https://deepseek.hunau.edu.cn',
  deepseekAppCode: '8y4GujZpuEo3A2bX',

  // Qiangzhi PC Academic System (JWXT)
  jwxtBaseUrl: 'http://jwxt.hunau.edu.cn',
  jwxtJsxsdBaseUrl: 'http://jwxt.hunau.edu.cn/jsxsd',
  jwxtSsoUrl: 'http://jwxt.hunau.edu.cn/jsxsd/sso.jsp',
  jwxtMainUrl: 'http://jwxt.hunau.edu.cn/jsxsd/framework/xsMainV.jsp',

  defaultUpgradeInsecureHosts: [
    'portal.hunau.edu.cn',
    'passport2.chaoxing.com',
    'passport2-api.chaoxing.com',
    'bxpt.hunau.edu.cn',
    'sun.hunau.edu.cn',
    'fin-serv.hunau.edu.cn',
  ] as readonly string[],

  defaultMobileUserAgent:
    'Mozilla/5.0 (Linux; Android 10; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Mobile Safari/537.36',

  chaoxingUserAgent:
    'Mozilla/5.0 (Linux; Android 16; MEIZU 20 Build/BQ2A.251110.001-BP2A.250605.031.A3; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/147.0.7727.55 Mobile Safari/537.36 (device:MEIZU 20) Language/zh_CN com.chaoxing.mobile.hunannongyedaxue/ChaoXingStudy_1000257_5.3_android_phone_53_234 (Kalimdor)',
} as const;
