# Twiggy release guide

Use separate Vercel, Railway, Neon, Redis, RabbitMQ and model quota settings for preview and production. All order activity is simulated. Keep login secrets, Neon state, tokens and database URLs outside Git. Use synthetic profiles.

## Neon

1. From the repo root install dependencies and log in with the Neon CLI. Link the intended project using `neon init -y --agent codex --org-id <org> --project-id <project>`. Use `neon checkout twiggy-preview --create` once, then `neon checkout twiggy-preview` to reconnect. Verify the active branch in Neon. New branches expire after seven days by default in neon.ts. Extend or replace a preview deliberately before expiry. Keep production on a persistent branch.
2. Run the following commands from the repository root with Node 24 on the trusted migration host. They explicitly load the CLI-managed .env. Ensure no stale database settings are exported in the shell. Use the unpooled owner connection for migrations and seeding, with TLS certificate verification. DIRECT_DATABASE_URL takes precedence over DATABASE_URL_UNPOOLED, then DATABASE_URL. Use a new empty database for a fresh installation. The migration moves the v1 public tables into schemas and retains compatibility views. Back up before upgrading. Avoid running legacy writers through the views.
3. Verify 120 restaurants, 3,000 dishes, zero changed catalogue rows on a repeat seed and 3,000 indexed vectors. The native Windows fallback can run without the vector extension. For hybrid retrieval, ensure vector is available at migration time.

```sh
node --env-file=.env --import tsx scripts/db.ts migrate
node --env-file=.env --import tsx scripts/db.ts seed
node --env-file=.env --import tsx scripts/db.ts seed
node --env-file=.env --import tsx scripts/retrieval.ts
pnpm build
pnpm preview:neon --smoke
```

The preview launcher starts loopback servers using the pooled preview URL. It sets verified TLS. The smoke test creates a temporary evaluator user and places and cancels a simulated order. Omit `--smoke` for interactive use. The launcher's shared CLI credentials are for development only. The default test runner refuses hosted databases. Keep the local Compose configuration in .env.twiggy-test when the Neon CLI owns .env.

## Railway

Build the root Dockerfile for each service from the same tested revision. Use the root railway.json with health checks at `/ready`. Keep only the gateway public. Set a fixed internal PORT on each service and use its private hostname with that port in the connection settings. The image binds to `::`. Keep internal HTTP on an isolated private network or supply HTTPS origins. Request signing authenticates the body and destination but does not encrypt traffic.

Each deployment requires SERVICE from the table, APP_ENV set to preview or production, APP_ORIGIN set to the canonical HTTPS frontend origin without a trailing slash, and the environment's random SERVICE_SECRET of at least 32 characters. Generate independent RATE_HASH_SECRET and CRON_SECRET values of similar length. Supply Redis over rediss with authentication and RabbitMQ over amqps. Keep every credential in the platform secret store.

Before starting, create NOLOGIN roles twiggy_identity, twiggy_catalogue, twiggy_cart, twiggy_order, twiggy_agent and twiggy_worker in the target branch. Apply [ops/grants.sql](ops/grants.sql) as owner after migration. Grant each group to a distinct unprivileged login with no other memberships. Use its pooled DATABASE_URL with sslmode=verify-full for every role except gateway. Never give the runtime the schema owner's password. Run the preview smoke and chat tests under the service logins before promotion.

| SERVICE | Additional settings |
| --- | --- |
| gateway | IDENTITY_URL, CATALOGUE_URL, CART_URL, ORDER_URL, AGENT_URL, REDIS_URL, RATE_HASH_SECRET, optional MCP_ALLOWED_ORIGINS and trusted ingress CIDRs in TRUSTED_PROXIES |
| identity | REDIS_URL, RATE_HASH_SECRET, CRON_SECRET and EVAL_TOKEN_ENABLED=true for grading |
| catalogue | REDIS_URL, EMBEDDING_MODEL=twiggy-subword-v1 and EMBEDDING_DIMENSIONS=256 |
| cart | Database and common settings |
| order | CART_URL |
| agent | GATEWAY_URL, REDIS_URL, RATE_HASH_SECRET, GOOGLE_GENERATIVE_AI_API_KEY, GENIE_MODEL, MODEL_PRICING_JSON, DAILY_MODEL_BUDGET_USD and DAILY_MODEL_CALL_LIMIT |
| worker | CART_URL and RABBITMQ_URL |

Use the same Redis instance and rate hash secret within one environment. Use the dated per-million-token price record shown in .env.example. Set a real provider spending limit. The application reserves estimated spend. Schedule a daily authenticated GET to `/api/cron/cleanup` with a Bearer CRON_SECRET from a protected job. Monitor unsent and dead checkout.outbox rows, broker depth and the twiggy.simulator.v1.dead queue separately from HTTP readiness. After fixing connectivity, replay dead messages with the original event ID. Requeue individual failed outbox records by resetting dead, attempts and available after investigating the cause. Repeated delivery is deduplicated in checkout.inbox.

## Vercel and promotion

Import the repository with root directory apps/web and enable files outside that directory so packages/contracts and the workspace lockfile are included. Use Node 24, pnpm and the package build command. Set GATEWAY_PUBLIC_URL to the public HTTPS gateway origin at build time. Give the frontend no database, broker or model credentials. Match APP_ORIGIN to the stable web alias. Verify the public grading routes can be reached without a platform login.

```sh
export BASE_URL=https://your-preview.example
curl -fsS "$BASE_URL/api/health"
pnpm smoke --base-url "$BASE_URL"
pnpm inspector
pnpm eval:live --base-url "$BASE_URL" --all --require-model
pnpm eval:report
```

Supply the agent's MODEL_PRICING_JSON to the evaluation process. Archive each run before starting another. Check streaming chat, cookie login, two-stage approval above ₹2,000, visibility across accounts, cancellation and reconnecting to order events from a browser. Verify the worker records delivery after a restart. Promote one revision at a time, repeating the owner jobs, service rollout and tests against isolated production resources. For rollback, restore compatible images and aliases together. Restore to a new database branch from the backup if the old writer is incompatible. Verify before switching traffic. Hosted rollback and production load testing are still pending.
