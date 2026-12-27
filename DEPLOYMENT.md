# Twiggy release guide

Use separate Vercel, Railway, Neon, Redis, RabbitMQ and model quota settings for preview and production. All order activity is simulated. Keep login secrets, Neon state, tokens and database URLs outside Git. Use synthetic profiles.

## Singapore deployment

| Component | Dashboard setup | Repository configuration |
| --- | --- | --- |
| Web | Vercel Hobby, GitHub, root `apps/web` | [Next.js routing and Singapore region](apps/web/vercel.json) |
| API and workers | Railway with gateway, agent and core | [Railway Singapore](railway.json) |
| Broker | Railway private service named `rabbitmq` | [RabbitMQ deployment](ops/rabbitmq/railway.json) |
| Database | Neon Free, AWS Asia Pacific 1, Singapore, `aws-ap-southeast-1` | PostgreSQL with pgvector |
| Cache and rate limits | Upstash Redis Free, Singapore primary, `ap-southeast-1` | Authenticated TLS connection |
| Genie | Google AI Studio | `gemini-3.5-flash-lite` |

The configuration files apply to connected projects. Create resources and select plans in each provider dashboard. Check [Railway limits](https://docs.railway.com/pricing/plans) and spending controls for four continuously running services and a broker volume. Verify that your account permits outbound access to the hosted dependencies.

## Neon

For an existing installation, apply [migration 003](migrations/003.sql) using the migration command below before rolling out the new services. Reapply [ops/grants.sql](ops/grants.sql) as the database owner for role-based logins. This adds group sessions and participant items, separates personal and group approvals, and lets the existing cleanup job remove expired sessions. A catalogue reseed is unnecessary for this upgrade. Deploy core, gateway, agent and web from the same revision.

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

Use four services in one Railway environment. Keep the existing private `rabbitmq` service and volume. Create three application services from the same revision with the repository root as build context, config path `/railway.json`, and no workspace-specific start override. The root Dockerfile runs `node --import tsx apps/service.ts`. It binds on `::` and Railway checks `/ready` at `PORT=8080`. Select only these services if the repository import offers additional workspaces.

| Service | SERVICE | Private address | Exposure |
| --- | --- | --- | --- |
| @twiggy/core | core | twiggycore.railway.internal | Private health on 8080 and signed RPC on 8081–8084 |
| @twiggy/agent | agent | twiggyagent.railway.internal | Private on 8080 |
| @twiggy/gateway | gateway | twiggygateway.railway.internal | HTTPS domain targeting 8080 |
| rabbitmq | Leave unset | rabbitmq.railway.internal | Private AMQPS on 5671 |

1. Verify the private DNS names in Networking. In [the template](ops/railway.env.example), copy the common block plus exactly one service block per application. Replace placeholders and adjust DNS names if necessary. Protect the private network. Request signing authenticates the body and destination without encrypting traffic.
2. Create the six NOLOGIN groups listed in [ops/grants.sql](ops/grants.sql) and apply that script as owner after migration. Use two non-owner logins with inherited memberships and pooled Neon URLs with `sslmode=verify-full`. Give the agent login only `twiggy_agent`. The core process shares one pool and needs the combined grants of its five roles. For example, after creating an unprivileged login named `twiggy_core_login`, run the following as the database administrator.

```sql
GRANT twiggy_identity, twiggy_catalogue, twiggy_cart, twiggy_order, twiggy_worker
TO twiggy_core_login;
```

3. Deploy the broker, core, agent and gateway in that order. Avoid running an old worker alongside core during cutover. Core starts identity on 8081, catalogue on 8082, cart on 8083 and order on 8084. The worker runs in process. Order and worker use the local cart over signed HTTP at `http://127.0.0.1:8083`. Remove any old `CART_URL` override on core unless deliberately routing elsewhere. Gateway needs the private cart URL from the template.
4. Check core's private `GET /ready`. It returns 503 and a list of failed roles until the four HTTP services pass their checks and the worker has completed a sweep, subscribed and run the outbox relay. Check broker TLS, database grants, catalogue seed counts and Redis if readiness fails. Use `/ready` for Railway health checks. Verify `/api/health` through Vercel from a supported area after the setup below.

For a standalone deployment of each role, use the individual settings table below and a separate restricted login per database role. Point the gateway and other callers to each service's own private hostname and port.

### Recover a deployment that exits with `Error: Set SERVICE`

Open each application service in Railway, choose **Variables**, and set `SERVICE` to the bare service name. For example, `@twiggy/core` needs `SERVICE=core`. Apply the changes and redeploy. Leave this variable off the broker. Never share one role across the project.

The updated server also recognizes bare roles and `@twiggy/<role>` names through [Railway's service name](https://docs.railway.com/variables/reference). It rejects a conflicting role. Custom names still need an explicit role. If you keep automatically imported names, check each private domain under Networking and adjust the internal URLs in the template to match. For [workspace imports](https://docs.railway.com/deployments/monorepo), keep the repository root available to each service and include shared code in the watch paths.

### Configure the frontend origin

Set `APP_ORIGIN` to the same stable Vercel frontend URL on gateway, agent and core. Standalone identity and order services need it too. Include `https://` and omit the trailing slash, path and query. Use the frontend domain users open in their browsers. On older revisions that require this variable on all services, share it with cart, catalogue and worker too. Redeploy affected services after changing variables.

Set APP_ENV to preview or production and SERVICE_SECRET to the same random value of at least 32 characters on all application services. Generate independent RATE_HASH_SECRET and CRON_SECRET values of similar length. Supply Redis over rediss with authentication and RabbitMQ over amqps. Keep every credential in the platform secret store.

The following table lists individual roles. Core uses the union of identity, catalogue, cart, order and worker settings with the loopback cart default described above. Never give the runtime the schema owner's password. Enable evaluation tokens only in an isolated grading environment.

| SERVICE | Additional settings |
| --- | --- |
| gateway | IDENTITY_URL, CATALOGUE_URL, CART_URL, ORDER_URL, AGENT_URL, REDIS_URL, RATE_HASH_SECRET, optional MCP_ALLOWED_ORIGINS and trusted ingress CIDRs in TRUSTED_PROXIES |
| identity | REDIS_URL, RATE_HASH_SECRET, CRON_SECRET and EVAL_TOKEN_ENABLED=true for grading |
| catalogue | REDIS_URL, EMBEDDING_MODEL=twiggy-subword-v1 and EMBEDDING_DIMENSIONS=256 |
| cart | Database and common settings |
| order | CART_URL |
| agent | GATEWAY_URL, REDIS_URL, RATE_HASH_SECRET, GOOGLE_GENERATIVE_AI_API_KEY, GENIE_MODEL, MODEL_PRICING_JSON, DAILY_MODEL_BUDGET_USD, DAILY_MODEL_CALL_LIMIT and optional OPENWEATHER_API_KEY |
| worker | CART_URL, RABBITMQ_URL and RABBITMQ_CA_PEM |

Run `pnpm check:env` with one service's exported variables, including `SERVICE` and `APP_ENV`. Each service also validates configuration at startup. Deploy the private dependencies before the gateway. Its health check calls the other five HTTP services.

### Private RabbitMQ

1. Use the same repository root and set the broker's config path to `/ops/rabbitmq/railway.json`. Attach a persistent volume at `/var/lib/rabbitmq`. Keep public networking disabled.
2. Set `RABBITMQ_DEFAULT_USER` to a non-guest account and `RABBITMQ_DEFAULT_PASS` to a long random URL-safe secret before the first boot. On an existing volume, rotate credentials through RabbitMQ and update the worker.
3. Supply three multiline PEM variables for [RabbitMQ TLS](https://www.rabbitmq.com/docs/ssl). Use `RABBITMQ_CA_PEM` for the CA certificate, `RABBITMQ_CERT_PEM` for the server certificate with DNS SAN `rabbitmq.railway.internal`, and `RABBITMQ_KEY_PEM` for the matching server key. Keep the CA signing key offline.
4. Set the two broker reference variables on core or the standalone worker using [the template](ops/railway.env.example). The worker authenticates over AMQPS on port 5671 and verifies the server against the CA. Keep the server key exclusive to the broker.

### Upstash and Google AI Studio

Copy the [Upstash Redis TCP connection](https://upstash.com/docs/redis/howto/connect-client) into `REDIS_URL` on core, gateway and agent. In a split deployment, identity and catalogue need this setting in place of core. Use `rediss://default:<encoded-password>@<host>:<port>`. The REST endpoint and REST token are incompatible with the Redis client.

For optional [OpenWeather](https://openweathermap.org/api/current) support, add `OPENWEATHER_API_KEY` only to Railway's `@twiggy/agent` service and redeploy that service. Keep the key out of Vercel. The agent needs outbound HTTPS to `api.openweathermap.org` when enabled and `api.open-meteo.com` for keyless forecasts and fallback. Both providers share the existing 15-minute Redis cache by city. A previous reading can appear until it expires. Weather requires no new service or database migration.

Put the Google AI Studio key on the agent only. Use [Gemini 3.5 Flash-Lite](https://ai.google.dev/gemini-api/docs/models/gemini-3.5-flash-lite) and the matching JSON rate card in the template. In a dashboard value field paste just the JSON object without the shell quotes. The estimates use [standard pricing](https://ai.google.dev/gemini-api/docs/pricing) in USD per million tokens. Set a positive daily dollar budget and call limit. Update the rates when the model or pricing changes.

### Operations

Use the same Redis instance and rate hash secret within one environment. Set a real provider spending limit. The application reserves estimated spend. Schedule a daily authenticated GET to `/api/cron/cleanup` with a Bearer CRON_SECRET from a protected job. Monitor unsent and dead checkout.outbox rows, broker depth and the twiggy.simulator.v1.dead queue separately from HTTP readiness. After fixing connectivity, replay dead messages with the original event ID. Requeue individual failed outbox records by resetting dead, attempts and available after investigating the cause. Repeated delivery is deduplicated in checkout.inbox.

## Vercel and promotion

For the city-scoped release, drain old API writers before applying `migrations/004.sql` through the migration command above. It nests cart lines and constraints by city, backfills order cities from restaurants and adds the delegate city field. Deploy the backend services and web app together before resuming traffic. Older clients cannot write the new cart format. Existing conversations without a verified city start fresh.

Before rolling out the location gate, set the same independent random `GEO_PROXY_SECRET` of at least 32 characters on Vercel and the Railway gateway. Use different values for preview and production. Keep it server-only and separate from `SERVICE_SECRET`. Roll out the proxy and backend together. The Next.js proxy signs [Vercel IP location headers](https://vercel.com/docs/headers/request-headers) for the API and MCP rewrites. The gateway rejects missing, invalid or expired location evidence for protected user requests. Without matching secrets, even nearby users see the unavailable screen.

Use the Vercel origin for API clients and MCP. Hosted availability depends on the public IP coordinates for each request. The city label and saved profile do not override the 50 km check. Run smoke tests and scheduled public API jobs from a supported area. Test overrides work only on local test or development servers.

Connect the [GitHub repository to Vercel](https://vercel.com/docs/git) and select `main` as the production branch for automatic deployments. Set the root directory to `apps/web` and enable files outside that directory so packages/contracts and the workspace lockfile are included. Use Node 24, pnpm and the package build command. In Railway, open the gateway's Settings → Networking → Public Networking and copy or generate a public domain targeting the gateway's PORT (8080 in this setup). In Vercel Project Settings → Environment Variables, set `GATEWAY_PUBLIC_URL` for the deployment environment to the full HTTPS gateway origin. Enter just the URL in the value field, with no quotes, variable name, or `/api` suffix. Save and redeploy. A bare generated `.up.railway.app` hostname is also accepted by the updated rewrite configuration. Give the frontend no database, broker or model credentials. Match APP_ORIGIN to the stable web alias. Verify the public grading routes can be reached without a platform login.

```sh
export BASE_URL=https://your-preview.example
curl -fsS "$BASE_URL/api/health"
pnpm smoke --base-url "$BASE_URL"
pnpm inspector
pnpm eval:live --base-url "$BASE_URL" --all --require-model
pnpm eval:report
```

For grading in an isolated preview, set `EVAL_TOKEN_ENABLED=true` on core before running the smoke and evaluation commands. Supply the agent's MODEL_PRICING_JSON to the evaluation process. Archive each run before starting another. Check streaming chat, cookie login, two-stage approval above ₹2,000, visibility across accounts, cancellation and reconnecting to order events from a browser. Verify the worker records delivery after a restart. Promote one revision at a time, repeating the owner jobs, service rollout and tests against isolated production resources. For rollback, restore compatible images and aliases together. Restore to a new database branch from the backup if the old writer is incompatible. Verify before switching traffic. Hosted rollback and production load testing are still pending.
