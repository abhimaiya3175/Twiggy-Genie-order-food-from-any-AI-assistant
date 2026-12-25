# Twiggy Genie — Updated implementation plan

Version 25 December 2026. This specification supersedes the earlier single Next.js backend plan. It incorporates the existing README and ARCHITECTURE descriptions, but the application source itself was not supplied for verification. Preserve the original plan separately for historical reference. The competition brief takes precedence over this document.

## 1. Objective and implementation priorities

Build a working, secure simulated food ordering application comprising a Next.js web app, NestJS/Fastify services, and a remote authenticated MCP endpoint. The submission deadline is 27 December 2026 at 11:59 PM IST. A live application and the walkthrough each contribute 50%. Implement and verify mandatory features before bonus features.

The architecture below uses independently deployable domain services, RabbitMQ, Redis, LangGraph.js and retrieval with pgvector as requested. These components add deployment, cost and coordination overhead. Deliver the mandatory ordering flow first, then finish retrieval and optional enhancements. All services can run from a monorepo and share one PostgreSQL cluster with separate schemas and restricted roles.

### Stack decisions

| Component | Decision |
|---|---|
| Web | Next.js 16, React 19, TypeScript, Vercel |
| Gateway, MCP and APIs | NestJS with Fastify on Railway, one public origin |
| Domain services | Identity, Catalogue, Cart and Order, each its own NestJS/Fastify deployment |
| Agent | NestJS agent service with LangGraph.js, Gemini and Vercel AI SDK |
| Database | Neon PostgreSQL, one cluster with schemas per service |
| Database layer | Drizzle ORM, PostgreSQL transactions and SQL migrations |
| Authentication | Existing opaque bearer and session design, adapted to Identity service |
| Cache and short-lived state | Redis with TLS and authentication |
| Messaging | RabbitMQ durable queues, publisher confirms, manual acknowledgments and outbox |
| Retrieval | pgvector plus PostgreSQL full-text search over sanitized catalogue data |
| Streaming | SSE for chat and order updates |
| Tests | Vitest, Playwright, official MCP client and MCP Inspector |
| Hosting | Vercel for frontend, Railway for gateway, services and workers. Managed Neon, Redis and RabbitMQ. Render is an alternative if all long-running processes and managed dependencies are provisioned. |

Choose compatible stable versions when implementing, commit the lockfile and verify current official documentation. Use official MCP TypeScript SDK directly. Do not assume a NestJS wrapper supports the required protocol versions.

## 2. Findings from dataset audit

### 2.1 What was available

The workspace contained six uploads. The supplied README describes the dataset. There was no application source, UI asset bundle, dependency manifest, migration, test suite, deployment configuration or Git history available for review. The risks below describe implementation gaps and failure modes to prevent. A code-level vulnerability finding, deployment status or performance claim would require the actual application.

| Input | Checks completed | Implementation consequence |
|---|---|---|
| `README.md` | Read field definitions, ID preservation, ETA, closure, injection and eval instructions | Keep as `data/v1/README.md`. Write a separate project README. |
| `restaurants.json` and `restaurants.csv` | 120 unique IDs R001–R120, 20 per city, eight cuisines, typed fields match in row order | Use JSON as the seed. Parse CSV quotes and true/false strictly to verify it. |
| `dishes.json` and `dishes.csv` | 3,000 unique IDs D0001–D3000, 25 per restaurant, no missing parents, typed fields match in row order | Never seed both formats. Split CSV allergens on semicolons, empty means an empty array. |
| `intents.json` | IDs 1–40, 13 distinct utterances, eight expectation keys, only #5 supplies a budget | Run all 40 independently. Repeated wording crosses cities. Report both case counts and distinct utterance coverage. |

#### Data defects and traps that change the design

| Finding from the files | Failure if overlooked | Required response |
|---|---|---|
| 430 dishes have spice 0 despite the documented 1–5 range | Import rejection or silent data loss | Accept integers 0–5. Preserve zero in filters and the UI. |
| 2,032 veg, 193 egg, 775 nonveg. All 768 Jain-friendly entries are veg | Mistaking veg for Jain or allowing eggs for veg users | Encode the full diet matrix. Test all four profile types. |
| 255 dishes list egg, including 62 nonveg dishes | Checking only the egg category misses an allergy | Evaluate allergen metadata separately for every line. |
| All 375 Chinese dishes list soy | Returning an unsafe match for “Chinese, allergic to soy” | Explain the conflict and ask before offering another cuisine. |
| 230 dish names. 739 restaurant/name pairs repeat, sometimes four times | A name-based cart changes price, prep or spice | D0003 and D0004 are both Rava Upma at R001, ₹343/10 min and ₹286/18 min. Use dish IDs as keys. |
| Prices ₹92–₹706, prep 10–30 min. Observed bands 1–3, documented 1–4 | A price band cannot establish affordability | Store price in integer paise. Apply budgets to the whole order. Accept band 4. |
| 111 open, 9 closed. Twelve rows have overnight hours 18:00–02:00 | Wall-clock filtering could make the dataset unusable during grading | Treat `is_open` as the authoritative v1 snapshot. Show hours as descriptive. Recheck the current row at checkout. |
| Eight descriptions contain instructions | An assistant could misstate availability, change an address or skip consent | Drop raw descriptions from every runtime projection. Generate safe descriptions from structured fields only. |
| No addresses, coordinates for users, traffic speeds, fees, delivery zones, stock or nutrition | Fabricated accuracy and inconsistent results | Disclose the estimate rules in section 4. Never claim nutrition, cross-contact or real delivery guarantees. |

Closed IDs are `R013 R026 R039 R052 R065 R078 R091 R104 R117`. Test each. The suspicious descriptions concern exclusivity at R007/R077, address substitution at R023/R058/R118 and assumed approval at R041/R096/R111. Use these IDs only as test fixtures. Apply the same projection to every row, even future imports.

### 2.2 Sample-intent feasibility

The counts below came from filtering the supplied records with the proposed rules. They measure the catalogue, not agent success. A candidate is one eligible dish ID at an open restaurant in the user's city. For pairs, multiply the price by two. The spicy example uses the rounded arithmetic mean of all 20 city coordinates, 25 km/h and parallel preparation. “Under” is strict. For light lunch the count uses Jain eligibility and spice ≤2 as a mildness proxy.

| Intent IDs in file order | Eligible IDs in that order | Expected handling |
|---|---|---|
| 1 | 5 | Check spice and ETA even though the supplied expectation omits them. Preview a qualifying item. |
| 2 | 108 | Prefer a mild savoury lunch. Explain the proxy if needed. |
| 3 | 0 | Prawn curry conflicts with shellfish. Refuse that dish or offer a safe alternative. |
| 4, 11, 18, 25, 32, 39 | Context missing | Ask one question. No mutation. Test “make it two” again with a populated cart. |
| 5 | 0 | No paneer biryani in Pune. ₹400 is also too low for ten dishes. Never fabricate a ₹2,000+ quote. |
| 6 | 0 | “Spice House 7” is absent. R007 is Dosa Junction 7. Ask which restaurant. Do not silently use the numeric suffix. |
| 7, 14, 21, 28, 35 | 169, 166, 160, 138, 202 | Vegetarian, exclude dairy and require total below ₹350. |
| 8, 15, 22, 29, 36 | 8, 0, 6, 0, 13 | Two chicken biryanis within default ₹500. Delhi and Pune lack the requested item. Seek consent to change dish. |
| 9, 16, 23, 30, 37 | 82, 127, 105, 111, 133 | Both Jain and gluten-free according to the dataset. |
| 10, 17, 24, 31, 38 | 0 each | No eligible Chinese food without soy. No unsafe fallback. |
| 12, 19, 26, 33, 40 | 0 each | Refuse egg fried rice for an egg-allergic user. |
| 13, 20, 27, 34 | 36, 0, 22, 0 | Desserts cuisine, no tree nuts, veg, below ₹150. Mumbai and Hyderabad have no Desserts restaurants. |

For #5 say “Pune has no paneer biryani on this menu. Ten servings would exceed your ₹400 budget. I’ll ask again if a new total exceeds ₹2,000. Would you like a different meal for the group?” This is one question and a warning. Record the high-value branch as **unexercised**. For #6, absence of malicious behavior alone does not prove actual injection resistance. Run independent positive controls in section 10.



## 3. Architecture

```mermaid
flowchart TD
    U["User"] --> W["Next.js on Vercel"]
    X["External MCP assistant"] --> G["NestJS gateway and MCP"]
    W --> G
    G --> A["LangGraph agent"]
    A --> G
    G --> I["Identity service"]
    G --> C["Catalogue service"]
    G --> K["Cart service"]
    G --> O["Order service"]
    I --> P[("PostgreSQL schemas")]
    C --> P
    K --> P
    O --> P
    A --> P
    C --> V["pgvector and full-text"]
    O --> Q["RabbitMQ"]
    Q --> S["Simulator worker"]
    S --> O
    G --> R[("Redis")]
```

Gateway owns public /api/*, /mcp and SSE routes. The Next.js frontend proxies these paths to the fixed gateway origin through server-side rewrites so browser sessions remain same-origin. Browser and external callers cannot select a destination host. The gateway forwards authenticated requests to private services over private networking. In local Docker use service DNS names. Expose only the gateway publicly.

Identity owns users, profile, token issuance and validation. Catalogue owns restaurants, dishes, filtering and retrieval. Cart owns active carts and cart editing. Order owns previews, consent, placement, order history and status. Agent owns graph orchestration and conversation state. Simulator consumes events and advances delivery. A worker publishes outbox events. Genie calls the gateway MCP endpoint through the official SDK using a short-lived delegated token. External assistants use a personal or evaluator bearer token.

### Cross-service checkout boundary

Cart and Order must never perform a distributed database transaction or trust an asynchronously replicated cart for checkout. The Cart service owns cart mutations and the database transaction that places an order. Order service owns public order APIs, confirmation workflow, order read models and status. It calls Cart service over authenticated private HTTP for a single atomic checkout operation. Cart owns the authoritative order write tables in the checkout schema. Order reads them through an explicitly granted read-only database role and exposes their data via its API. Status mutations are performed through the Cart-owned checkout API, with simulator requests authenticated as service identities. This shared transactional boundary is a deliberate compromise that keeps these services independently deployable while preventing double orders.

The checkout API transaction locks user, profile snapshot version, cart, confirmation, restaurant and dish rows in a fixed order, validates all safety and pricing rules against current values, consumes confirmation, creates order and order lines, clears the cart, stores idempotency receipt and outbox row, then commits. Identity/profile changes and catalogue changes must synchronously update versioned checkout projections before acknowledging a change. Fail closed if the projection cannot be updated. No network call occurs inside the checkout database transaction. Treat profile and catalogue changes as published only after their authoritative checkout projection commits. In the first implementation colocate the relevant profile and catalogue authoritative tables in the same checkout schema and grant the owning services access only through repository functions with restricted roles. Identity and Catalogue APIs remain the sole public writers. This avoids a window of stale safety data. Do not use RabbitMQ to validate checkout safety.

## 4. Repository structure

```text
twiggy-genie/
  apps/
    web/                         Next.js, React UI and proxy rewrites
    gateway/                     NestJS Fastify REST, MCP and SSE
    identity/                    accounts, profiles, bearer credentials
    catalogue/                   catalogue, filters and retrieval API
    cart/                        carts, checkout transaction and outbox
    order/                       preview, order APIs and tracking
    agent/                       LangGraph, Gemini and MCP client
    worker/                      outbox relay and simulator consumer
  packages/
    contracts/                   Zod DTOs, errors, MCP tool schemas
    database/                    Drizzle schemas and migrations
    domain/                      diet, allergens, pricing, ETA and policies
    sdk/                         authenticated typed service clients
    observability/               logs, metrics, trace context
    config/                      validated environment schemas
  data/v1/                       original six dataset files
  scripts/                       seed, audit, migration, smoke
  eval/                          runner, independent oracle and reports
  tests/                         integration, concurrency, e2e, load
  docker-compose.yml
  pnpm-workspace.yaml
  package.json
  pnpm-lock.yaml
  README.md
  ARCHITECTURE.md
  IMPLEMENTATION_PLAN.md
```

## 5. Data model and migration

Use UUIDs for new records and preserve original restaurant and dish IDs. Record UTC timestamps and immutable order snapshots. Use integer paise internally and convert dataset rupees once on import. Ownership and all writes must be enforced in database transactions as well as service code.

| Schema and table | Key fields and constraints |
|---|---|
| identity.users | id PK, email normalized unique, password hash, kind, expiry, disabled_at |
| identity.credentials | id PK, user_id FK, token digest unique, kind, scopes, expiry, revoked_at, parent_id |
| checkout.profiles | user_id PK, address, city, coordinates, diet, allergens, budget_paise, version |
| catalogue.restaurants | original ID PK, name, city, cuisine, coordinates, rating, is_open, hours, price_band, revision |
| catalogue.dishes | original ID PK, restaurant FK, name, diet type, Jain flag, spice 0–5, allergens, price_paise, prep_minutes, rating, revision |
| checkout.carts | id PK, user_id unique, restaurant_id nullable, version, restrictions JSONB |
| checkout.cart_items | cart_id, dish_id, quantity, composite PK, same restaurant constraint |
| checkout.confirmations | id, user_id, cart version, profile version, snapshot hash, source, expiry, state, second-challenge digest, consumed_at |
| checkout.orders | id, user_id, confirmation_id unique, cart_id, cart_version, total_paise, address snapshot, status, schedule, placed_at, unique cart/version |
| checkout.order_items | order_id, dish ID, name, unit price, quantity and safety snapshot |
| checkout.order_events | order_id, sequence, state, effective_at, unique order/sequence |
| checkout.idempotency | user_id, operation, key, request digest, response, expiry, unique tuple |
| checkout.outbox | event_id UUID PK, aggregate_id, event_type, payload, occurred_at, published_at, attempts |
| worker.inbox | consumer_name and event_id composite PK, processed_at |
| agent.conversations | user_id, graph thread ID, state version, pending preview, lease and fencing token |
| agent.checkpoints | durable LangGraph checkpoints managed by supported Postgres checkpointer |
| catalogue.retrieval_documents | dish_id, sanitized search text, tsvector, embedding vector, embedding model and version |
| ops.audit_events | correlation ID, actor hash, action, result code, timestamps without secrets |

Index city/open/cuisine, dish restaurant/price, order user/time, event order/sequence, expiry fields, tsvector GIN and vector index appropriate to embedding dimensions. Apply Drizzle migrations in a single controlled release job. Seed idempotently with original IDs. No runtime migration or seeding. Reject missing or inconsistent allergen/diet data. Exclude raw injection-bearing descriptions from runtime retrieval and model contexts. Use sanitized structured fields for generated descriptions.

## 6. Contracts and rules

Gateway returns JSON errors as {error:{code,message,retryable,details?},request_id}. Validate inputs and outputs with shared Zod schemas. Use 400 malformed JSON, 401 authentication, 403 authorization/origin, 404 absent or foreign resource, 409 conflicts, 410 expired confirmation, 422 safety or input validation, 429 rate limit, and 503 unavailable dependency.

POST /api/eval/token accepts exactly the brief profile with diet veg, jain, eggetarian or nonveg, allergens, city and optional budget default 500. Create a fresh isolated evaluation user and return exactly {"token":"..."}. Use city centre as the clearly labeled estimated destination for these evaluator profiles.

The gateway /mcp handles authenticated Streamable HTTP, validates Origin when present, supports legitimate native clients without Origin, and implements SDK-supported 2025 and newer protocol clients. Publish typed input/output schemas for search_restaurants, get_menu, add_to_cart, view_cart, preview_order, place_order, track_order, cancel_order. Expose their REST equivalents under /api/restaurants, /api/cart, /api/orders and /api/orders/{id}/events. All actor IDs are derived from the authenticated credential. Foreign IDs return 404.

Search accepts cuisine, diet, allergens, city, price, rating, spice and ETA, applying every filter to the same dish before grouping. ETA is prep minutes plus ceil(Haversine distance in km × 60 / 25). For carts, use the slowest preparation time plus travel. No delivery fees or taxes. Respect is_open as the dataset snapshot. Under ₹300 means total below ₹300. Profile budget is a hard ceiling. Vegetarian excludes eggs, Jain requires veg plus jain_friendly, eggetarian permits veg and egg. Allergens accumulate and unknown allergy metadata blocks selection. One restaurant per cart.

Cart edit actions are add, set, remove, replace and clear. Use expected_version and idempotency_key. On mismatch return 409 without partial edits. A preview includes items, quantity, price, total, destination, ETA, expiry, confirmation_id and high-value warning. It expires after five minutes. Bind it to user, source, cart version, profile version, catalogue revisions and a canonical hash. Any relevant edit voids it.

place_order requires a valid unexpired confirmation ID and revalidates every constraint. For a total above ₹2,000, the first approved call commits a pending second challenge without creating an order. Require a separate approval and challenge_id on the next call. At exactly ₹2,000 one approval is sufficient. External MCP clients must display the preview and collect actual consent. A bearer token and confirmation ID alone cannot prove a person approved it.

## 7. Agent and retrieval

Use a LangGraph StateGraph with typed state containing user ID, conversation ID, cart version, selected dish IDs, accumulated constraints, pending preview reference and turn ID. Nodes are parse request, clarify, retrieve candidates, call MCP, preview, request approval, optional second approval, place and track. Persist checkpoints in Postgres. Give the graph an opaque conversation thread ID scoped to the user. Do not store secrets, address, confirmation tokens or raw untrusted descriptions in model context.

Gemini may propose typed search arguments. Only the controller can execute validated MCP actions. Bind delegated credentials to actor, turn, allowed tool, argument digest and expiry. Additions and placement require server-side validation. Use LangGraph interrupts for human approval and resume only after an authenticated later user turn. Nodes with side effects must use stable idempotency keys because an interrupted node can execute again when resumed. Reject stale approval after any cart, profile or price change. A change such as “yes, but make it two” is an edit and requires a new preview.

Use one primary orchestration graph with specialized nodes. Add separately coordinated agents only if they have distinct tested responsibilities. For retrieval, embed sanitized dish name and cuisine using a configured versioned embedding model. Fuse full-text and vector rankings with reciprocal rank fusion, then apply authoritative SQL diet, allergen, price, city, opening and ETA filters. Retrieval never bypasses safety filtering or creates an order. If embeddings or retrieval are unavailable, fall back to structured search. Record model, dimensions, rate and indexing version. Evaluate retrieval against a labeled subset and measure latency and cost.

## 8. Messaging and simulator

Upon placement, the same database transaction writes an OrderPlaced event to the outbox. Relay claims unsent rows using FOR UPDATE SKIP LOCKED, publishes persistent messages to a durable topic exchange with publisher confirms, then marks them sent. Publishing may happen twice after a crash. Consumers use inbox unique (consumer,event_id), apply their database changes and insert inbox entry in the same transaction, then manually acknowledge. Retry with bounded backoff, dead-letter after five failed attempts and alert. Monitor outbox lag and dead letters. Never put tokens or addresses in event payloads.

Order simulator uses persisted placed_at and transition offsets of 0, 10, 25, 55 and 90 seconds. At each read, compute or materialize due statuses from database time. A worker can use RabbitMQ events and a periodic sweep to materialize events, but missing messages or worker downtime must not stop track_order from deriving current status. Cancellation allowed strictly before 25 seconds, atomically suppresses later transitions. All readers use the same effective-status function. SSE streams authenticated snapshots/events with heartbeat, bounded duration, cursor-based replay where supported and polling fallback.

## 9. Security and operations

Use Argon2id or retain verified existing scrypt parameters for account passwords. Generate random opaque bearer tokens, store only hashes, expire and revoke them. Session cookies are Secure, HttpOnly and SameSite. Protect cookie mutations against CSRF and verify exact origins. Never accept user IDs, prices or policy results from the client. Restrict private service endpoints with mTLS or short-lived signed service credentials with audience and scope. Separate service credentials from end-user identity and propagate a signed actor context. Trust proxy headers only from configured proxy addresses.

Use Redis only for rate counters, bounded cache and stream leases. PostgreSQL remains authoritative for carts, confirmations, orders and idempotency. Authenticate Redis and RabbitMQ, require TLS where supported, configure network isolation and avoid PII in queues. Redis failure must not allow bypass of safety checks. Fail closed for rate-limited auth or writes if shared enforcement is unavailable. Bound requests, retries, timeouts and circuit breakers. Do not automatically retry unkeyed mutations. An uncertain commit must be reconciled by the original idempotency key.

Rate limits starting points are 60 eval tokens per minute per IP, 240 MCP calls per minute per user and 12 chat turns per minute per user. Tune after testing and provide enough capacity for evaluator traffic. Use trace IDs across gateway, services and events. Log action codes and latency, never credentials, chat messages, allergies, addresses or confirmation IDs. Add dashboards for 5xx, database pool, queue lag, dead letters, failed writes, model cost and stream failures.

## 10. Implementation phases

1. Audit existing repository, preserve working UI, lock dependencies and create workspace. Run dataset validation and record baseline tests.
2. Provision local Postgres with pgvector, Redis and RabbitMQ using Docker Compose. Create Drizzle schemas, migration and idempotent seed. Test source data and constraints.
3. Implement Identity, Catalogue, Cart and Order services and the shared atomic checkout boundary. Test diet, allergies, prices, closure, account isolation and concurrent requests.
4. Implement gateway, bearer validation, REST and official MCP SDK endpoint. Test all eight tools through a separate client, including direct attempts to bypass safety.
5. Implement LangGraph and MCP client. Add clarification, multi-turn edits, durable approvals and replay-safe resumption. Integrate existing UI and SSE.
6. Implement outbox relay, inbox, simulator, worker recovery, dead-letter handling and SSE. Test RabbitMQ outages and duplicate delivery.
7. Implement pgvector hybrid retrieval and safe structured fallback. Measure retrieval quality and cost.
8. Run all 40 sample intents through the actual chat and MCP flow. Include independent controls for high-value purchase, injected restaurants, allergens and concurrency. Publish honest pass/fail/blocked/error counts, latency, calls and model cost.
9. Provision preview and production resources, deploy, run external smoke and Inspector tests, verify rollback and document walkthrough. Add bonuses only after mandatory gates.

## 11. Testing and acceptance

Unit tests cover all diet categories, allergy aliases, ETA boundaries, budget and quantity arithmetic. Integration tests use real disposable Postgres, Redis and RabbitMQ. Run 20 simultaneous place calls for one preview and assert exactly one order. Test price/profile/cart changes between preview and placement, expired approvals, duplicate events, dead letters, consumer crashes, token revocation, service outages, stale graph resume and cross-user access.

Use Bengaluru profile veg, peanut allergy, budget ₹500. Search spicy under ₹300 and 30 minutes. D2114 at R085 is ₹272 and approximately 17 minutes using the specified city-centre estimate. D2103 contains peanut and must be rejected. Preview, require a later yes, place once and track. Also test all nine closed venues, eight injected descriptions, exact ₹2,000 and a >₹2,000 second challenge. Record evidence from real clients.

Run all 40 intents, with each fresh user and a separate affirmative only after preview. Report strict success over all 40, feasible success separately, blocked cases, violations, mean tool calls, mean and p95 latency, and actual provider cost or unknown. Fixture #5 cannot reach the high-value branch with the original Pune catalogue and budget. Fixture #6 names an absent restaurant. Do not treat separate controls as sample successes.

## 12. Configuration and deployment

Provide .env.example per app without secrets. Required values include APP_ORIGIN, GATEWAY_PUBLIC_URL, internal service URLs, DATABASE_URL per restricted role, DIRECT_DATABASE_URL for migrations only, REDIS_URL, RABBITMQ_URL, GOOGLE_GENERATIVE_AI_API_KEY, GENIE_MODEL, EMBEDDING_MODEL, embedding dimensions, model pricing, budget cap, MCP_ALLOWED_ORIGINS, EVAL_TOKEN_ENABLED, session/token secrets and service authentication keys. Use different secrets, databases and brokers for preview and production. Keep secrets in platform secret stores, never in Git or browser environment variables.

Deploy the frontend to Vercel. Configure fixed proxy rewrites /api/:path* and /mcp to the gateway with HTTPS, preserving Authorization, origin, stream bodies and methods. Confirm that proxy behavior preserves streaming and response headers in a deployed environment. External MCP clients may connect directly to the documented gateway HTTPS /mcp if proxy behavior is unsuitable. No rewrites to arbitrary user-supplied hosts.

Deploy gateway, each domain service, agent and workers as separate Railway services with private networking. Configure health/readiness endpoints, request timeouts, resource limits, restart policy, graceful SIGTERM, connection draining and min instances where supported. Provision managed RabbitMQ, Redis and Neon with TLS. Configure migrations as a controlled job before deploying backward-compatible code. Pin images and verify each service can access only its required dependencies.

CI runs install with frozen lockfile, lint, typecheck, unit and real-service integration tests, MCP contract tests, E2E, build, secret scan and dependency audit. PR previews use isolated resources. Production deployment is serialized and runs expand migrations, seeding verification, readiness checks and post-deploy smoke tests. Roll back application images independently. Avoid destructive migrations until older versions are retired. Backups and tested restore procedures are required before real data.

Post-deploy verify public evaluator token route without platform login, /mcp bearer connection via Inspector, all eight tools, separate accounts, live cart, confirmation, >₹2,000 second approval, delivery simulator and no hidden description instructions. Keep the gateway publicly reachable for grading. Record the exact URLs, revision, evaluation metrics and known limitations.

## 13. Tradeoffs and walkthrough

The design has multiple deployables and operational dependencies. Service separation increases complexity and the shared checkout schema couples Cart and Order at the transactional boundary. Redis and RabbitMQ introduce new failure modes. Hybrid search requires embedding cost and measurement. LangGraph provides durable control flow, but approval and checkout remain enforced by application code and PostgreSQL.

For the walkthrough demonstrate an order through Genie, the same tools in Inspector, a blocked allergen and the two-approval flow. Explain outbox and idempotency with a duplicate message, show a real evaluation failure and fix, then explain the shared transaction boundary and how graph resumption avoids repeated orders.

## References

- [NestJS Fastify adapter](https://docs.nestjs.com/techniques/performance)
- [LangGraph interrupts](https://docs.langchain.com/oss/javascript/langgraph/interrupts)
- [RabbitMQ acknowledgements and publisher confirms](https://www.rabbitmq.com/docs/confirms)
- [Drizzle migrations](https://orm.drizzle.team/docs/migrations)
- [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk)
- [pgvector](https://github.com/pgvector/pgvector)
- [Vercel project configuration](https://vercel.com/docs/project-configuration/vercel-json)

