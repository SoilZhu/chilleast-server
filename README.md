# chilleast-server

Stateless Cloudflare Workers TypeScript API server for ChillEast (HUNAU), built strictly against the `chilleast_core` interface contracts (`docs/ts_server_contract.md` and `docs/contracts/*.md`).

## Development

```bash
npm install
npm run typecheck
npm test
npm run dev
```

## Configuration

- `SESSION_KEY`: AES-GCM secret (>= 32 chars) used to seal/open `X-Client-Session` tokens (`wrangler secret put SESSION_KEY`).

## Contract & Fixture Parity

Tests in `test/` validate parsers directly against `../chilleast_core/test/fixtures/` (`expected-*.json` and `schema-*.json` via Ajv Draft 2020-12).
