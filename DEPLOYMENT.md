# Twiggy release guide

Use separate Vercel, Railway, Neon, Redis, RabbitMQ and model quota settings for preview and production. All order activity is simulated. Keep login secrets, Neon state, tokens and database URLs outside Git. Use synthetic profiles.

## Singapore deployment

| Component | Dashboard setup | Repository configuration |
| --- | --- | --- |
| Web | Vercel Hobby, GitHub, root `apps/web` | [Next.js routing and Singapore region](apps/web/vercel.json) |
| API and workers | Railway Trial or Hobby, one service for each role below | [Railway Singapore](railway.json) |
| Broker | Railway private service named `rabbitmq` | [RabbitMQ deployment](ops/rabbitmq/railway.json) |
| Database | Neon Free, AWS Asia Pacific 1, Singapore, `aws-ap-southeast-1` | PostgreSQL with pgvector |
| Cache and rate limits | Upstash Redis Free, Singapore primary, `ap-southeast-1` | Authenticated TLS connection |
| Genie | Google AI Studio | `gemini-3.5-flash-lite` |

The configuration files apply to connected projects. Create resources and select plans in each provider dashboard. Check [Railway limits](https://docs.railway.com/pricing/plans) and spending controls for eight continuously running services and a volume. Verify that your account permits outbound access to the hosted dependencies.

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

Connect the repository at its root. Create seven services named exactly as in the table, using the same revision and config path `/railway.json`. The root Dockerfile serves every role. The config sets one replica per service in [Singapore](https://docs.railway.com/deployments/regions) and checks `/ready`. Set `PORT=8080` on each service. Publish only the gateway on HTTPS and target port 8080. Use [the environment template](ops/railway.env.example) for private service origins and select variables by role. Keep the broker on its own configuration below. The image binds to `::`. Keep internal HTTP on an isolated private network or supply HTTPS origins. Request signing authenticates the body and destination but does not encrypt traffic.

### Recover a deployment that exits with `Error: Set SERVICE`

Open each application service in Railway, choose **Variables**, and set `SERVICE` to the bare role from the first column below. For example, `@twiggy/cart` needs `SERVICE=cart`. Apply the changes and redeploy. Leave this variable off the broker. Never share one role across the project.

The updated server also recognizes bare roles and `@twiggy/<role>` names through [Railway's service name](https://docs.railway.com/variables/reference). It rejects a conflicting role. Custom names still need an explicit role. If you keep automatically imported names, check each private domain under Networking and adjust the internal URLs in the template to match. For [workspace imports](https://docs.railway.com/deployments/monorepo), keep the repository root available to each service and include shared code in the watch paths.

Set APP_ENV to preview or production, APP_ORIGIN to the canonical HTTPS frontend origin without a trailing slash, and SERVICE_SECRET to the same random value of at least 32 characters on all seven application services. Generate independent RATE_HASH_SECRET and CRON_SECRET values of similar length. Supply Redis over rediss with authentication and RabbitMQ over amqps. Keep every credential in the platform secret store.

Before starting, create NOLOGIN roles twiggy_identity, twiggy_catalogue, twiggy_cart, twiggy_order, twiggy_agent and twiggy_worker in the target branch. Apply [ops/grants.sql](ops/grants.sql) as owner after migration. Grant each group to a distinct unprivileged login with no other memberships. Use its pooled DATABASE_URL with sslmode=verify-full for every role except gateway. Never give the runtime the schema owner's password. Run the preview smoke and chat tests under the service logins before promotion.

| SERVICE | Additional settings |
| --- | --- |
| gateway | IDENTITY_URL, CATALOGUE_URL, CART_URL, ORDER_URL, AGENT_URL, REDIS_URL, RATE_HASH_SECRET, optional MCP_ALLOWED_ORIGINS and trusted ingress CIDRs in TRUSTED_PROXIES |
| identity | REDIS_URL, RATE_HASH_SECRET, CRON_SECRET and EVAL_TOKEN_ENABLED=true for grading |
| catalogue | REDIS_URL, EMBEDDING_MODEL=twiggy-subword-v1 and EMBEDDING_DIMENSIONS=256 |
| cart | Database and common settings |
| order | CART_URL |
| agent | GATEWAY_URL, REDIS_URL, RATE_HASH_SECRET, GOOGLE_GENERATIVE_AI_API_KEY, GENIE_MODEL, MODEL_PRICING_JSON, DAILY_MODEL_BUDGET_USD and DAILY_MODEL_CALL_LIMIT |
| worker | CART_URL, RABBITMQ_URL and RABBITMQ_CA_PEM |

Run `pnpm check:env` with one service's exported variables, including `SERVICE` and `APP_ENV`. Each service also validates configuration at startup. Deploy the private dependencies before the gateway. Its health check calls the other five HTTP services.

### Private RabbitMQ

1. Use the same repository root and set the broker's config path to `/ops/rabbitmq/railway.json`. Attach a persistent volume at `/var/lib/rabbitmq`. Keep public networking disabled.
2. Set `RABBITMQ_DEFAULT_USER` to a non-guest account and `RABBITMQ_DEFAULT_PASS` to a long random URL-safe secret before the first boot. On an existing volume, rotate credentials through RabbitMQ and update the worker.
3. Supply three multiline PEM variables for [RabbitMQ TLS](https://www.rabbitmq.com/docs/ssl). Use `RABBITMQ_CA_PEM` for the CA certificate, `RABBITMQ_CERT_PEM` for the server certificate with DNS SAN `rabbitmq.railway.internal`, and `RABBITMQ_KEY_PEM` for the matching server key. Keep the CA signing key offline.
4. Use the two worker reference variables in [the template](ops/railway.env.example). The worker authenticates over AMQPS on port 5671 and verifies the server against the CA. Keep the server key exclusive to the broker.

### Upstash and Google AI Studio

Copy the [Upstash Redis TCP connection](https://upstash.com/docs/redis/howto/connect-client) into `REDIS_URL` on the four roles listed above. Use `rediss://default:<encoded-password>@<host>:<port>`. The REST endpoint and REST token are incompatible with the Redis client.

Put the Google AI Studio key on the agent only. Use [Gemini 3.5 Flash-Lite](https://ai.google.dev/gemini-api/docs/models/gemini-3.5-flash-lite) and the matching JSON rate card in the template. In a dashboard value field paste just the JSON object without the shell quotes. The estimates use [standard pricing](https://ai.google.dev/gemini-api/docs/pricing) in USD per million tokens. Set a positive daily dollar budget and call limit. Update the rates when the model or pricing changes.

### Operations

Use the same Redis instance and rate hash secret within one environment. Set a real provider spending limit. The application reserves estimated spend. Schedule a daily authenticated GET to `/api/cron/cleanup` with a Bearer CRON_SECRET from a protected job. Monitor unsent and dead checkout.outbox rows, broker depth and the twiggy.simulator.v1.dead queue separately from HTTP readiness. After fixing connectivity, replay dead messages with the original event ID. Requeue individual failed outbox records by resetting dead, attempts and available after investigating the cause. Repeated delivery is deduplicated in checkout.inbox.

## Vercel and promotion

Connect the [GitHub repository to Vercel](https://vercel.com/docs/git) and select `main` as the production branch for automatic deployments. Set the root directory to `apps/web` and enable files outside that directory so packages/contracts and the workspace lockfile are included. Use Node 24, pnpm and the package build command. Set GATEWAY_PUBLIC_URL to the public HTTPS gateway origin at build time. Give the frontend no database, broker or model credentials. Match APP_ORIGIN to the stable web alias. Verify the public grading routes can be reached without a platform login.

```sh
export BASE_URL=https://your-preview.example
curl -fsS "$BASE_URL/api/health"
pnpm smoke --base-url "$BASE_URL"
pnpm inspector
pnpm eval:live --base-url "$BASE_URL" --all --require-model
pnpm eval:report
```

Supply the agent's MODEL_PRICING_JSON to the evaluation process. Archive each run before starting another. Check streaming chat, cookie login, two-stage approval above ₹2,000, visibility across accounts, cancellation and reconnecting to order events from a browser. Verify the worker records delivery after a restart. Promote one revision at a time, repeating the owner jobs, service rollout and tests against isolated production resources. For rollback, restore compatible images and aliases together. Restore to a new database branch from the backup if the old writer is incompatible. Verify before switching traffic. Hosted rollback and production load testing are still pending.
