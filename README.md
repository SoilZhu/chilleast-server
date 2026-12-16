# chilleast-server

[自在东湖](https://github.com/SoilZhu/ChillEast) 的无状态边缘 API 服务（Cloudflare Workers + TypeScript），遵循 `chilleast_core` 的接口契约与解析规范。

---

## 模块概览

| 模块 | 路径 | 说明 |
| --- | --- | --- |
| **运行入口** | `src/index.ts` | Hono 应用入口、CORS、健康检查（`/health`、`/api/health`）、统一异常与响应信封处理 |
| **核心协议与会话** | `src/core/` | 逐跳 HTTP 客户端（`CampusHttpClient`）、`CampusCookieJar`、AES-GCM 无状态会话（`X-Client-Session`）、`DkywCrypto`、CIMS RSA、MD5 与 GBK 编解码 |
| **认证与会话** | `src/domains/auth/` | CIMS/CAS 登录、融合门户身份解析、子系统 CAS 换票与移动教务 OAuth Token 获取（`/api/auth/*`） |
| **教务与学习** | `src/domains/academic/`、`src/domains/study/` | 课表、学期与成绩、考试安排、空教室、作业与校园通知（`/api/academic/*`、`/api/study/*`、`/api/campus/notices/*`） |
| **图书馆** | `src/domains/library/` | 座位预约（选座、快速匹配、签到、退座、取消）与 OPAC 馆藏检索（`/api/library/*`） |
| **校园生活** | `src/domains/campus/` | 校园卡信息与付款码、消费流水、宿舍信息、电费查询与充值（`/api/campus/*`、`/api/v1/electricity/*`） |
| **校务服务** | `src/domains/services/` | 阳光服务（GBK 表单与信件查询）与后勤报修（JSON-RPC + Stamp 签名）（`/api/campus/sunshine/*`、`/api/campus/repair/*`） |
| **学工系统** | `src/domains/xgxt/` | 请假申请/撤销/时长计算与问卷调查（`/api/xgxt/*`） |
| **云盘与同步** | `src/domains/cloudisk/` | 超星云盘文件读写与双轨云备份仲裁（`/api/study/cloudisk/*`、`/api/cloudisk/*`） |
| **天气** | `src/domains/weather/` | 官方中国天气网区级数据优先、CMA 兜底，输出统一的当前天气/预报/预警（`/api/weather`，公开无需登录） |

---

## 快速开始

```bash
npm install
cp .dev.vars.example .dev.vars   # 本地开发必填 SESSION_KEY

# 本地开发
npm run dev

# 配置生产环境会话密钥（>= 32 位随机字符串）
npx wrangler secret put SESSION_KEY

# 部署到 Cloudflare Workers
npm run deploy
npm run deploy:dev
```

---

## 开发与测试

```bash
npm run check        # typecheck + biome lint + vitest
npx wrangler deploy --dry-run
```

---

## 接口契约

所有端点均遵循 `chilleast_core` 定义的统一响应信封与分域契约。

---

## 开源协议与商标声明

- **源代码协议**：采用 [MIT License](LICENSE) 开源。
- **商标与名称限制**：MIT 协议仅授权源代码本身，**不授予**使用 **ChillEast**、**自在东湖** 等项目名称、Logo、标识或相关域名的权利。详见 [TRADEMARK.md](TRADEMARK.md)。
