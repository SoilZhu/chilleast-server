# Repository Guidelines for AI Agents

- **Contract Alignment**: `chilleast-server` implements the stateless campus REST gateway contracts defined by `chilleast_core`. Keep response envelopes (`okJson` / `errorJson`) and domain payloads aligned with `chilleast_core/test/fixtures`.
- **Stateless Security**: Never persist user credentials, cookies, or session data in KV/D1/R2. Keep `getSessionSecret` strict — never introduce a hardcoded fallback secret.
- **No Secrets in Repo**: Never commit `.dev.vars` or real keys (`SESSION_KEY`, `ACCOUNT_PEPPER`, `ICS_API_KEY`).
- **Mandatory Checks**: Before finishing any change, always run `npm run typecheck`, `npm run lint`, `npm test`, and `npx wrangler deploy --dry-run`.
