# Twiggy architecture

## Request flow

```mermaid
flowchart LR
    Browser -->|Session and SSE| Web[Next.js]
    Web --> G[Gateway]
    External[External assistant] -->|Bearer| G
    G --> Agent[LangGraph]
    Agent -->|Typed search proposal| Model[Gemini]
    Agent -->|Delegated MCP| G
    G --> Identity
    G --> Catalogue
    G --> Cart
    G --> Order
    Order -->|Checkout| Cart
    Cart --> PG[(PostgreSQL)]
    Worker -->|Outbox| PG
    Worker <-->|Publisher confirms and manual ack| RabbitMQ
    Worker -->|Apply and sweep| Cart
    G --> Redis
    Catalogue --> Redis
```

For example, a Bengaluru request for two dosas from Sweet Corner 85 with a ₹599 limit matches both the venue and dish on the server. The controller keeps the requested servings, cart version and restrictions with the choices. Selecting a choice uses a versioned edit, then returns an itemized preview. Only a later approval with the corresponding reference can place it. The client discards old choices and receives cart updates on focus, by a same-origin tab notification or every 15 seconds while visible.

The Next.js App Router serves the React client. Build-time rewrites forward /api/* and /mcp to a fixed gateway origin. The gateway hosts the official SDK Streamable HTTP transport and authenticates through Identity. All internal RPC requests carry a short-lived signed envelope with destination and trace ID. Only the gateway needs public ingress. The six NestJS/Fastify roles and the worker share apps/service.ts. Each runs on a separate listener locally and can be deployed as a separate process.

- `packages/contracts/index.ts` defines strict tool arguments, response projections and fixed city centres. `scripts/db.ts` validates the original six inputs and compares CSV values against JSON. The checkout has LF CSV files. Hash verification reconstructs the manifest's CRLF representation in memory. The files remain untouched. Restaurant descriptions are discarded at import. Only the evaluator reads sample prompts and expectations.
- `migrations/001.sql` uses relational keys and JSONB for profiles, cart lines, rules, tool receipts, turn events and immutable order snapshots. Single-user writes take a user row lock. The database enforces a single live preview per user, unique order per preview, unique order per user and cart revision, and unique keyed operation per user. Stable sorts and a digest of the current quote, profile revision and restrictions detect stale approvals. The seed takes an advisory lock and rejects reassignment and silent deletes.
- `apps/identity/auth.ts` hashes passwords with salted scrypt and stores only digests of opaque random tokens. Sessions last seven days, personal tokens 30 days, evaluation tokens one day. Browser cookies are HttpOnly, SameSite Strict and Secure with HTTPS. Origin checks, JSON content types and fetch metadata protect browser writes. Mixed credentials fail. Identity comes from the credential on every read or write. The system has no production payment path.
- `apps/agent/chat.ts` serializes turns with a 60-second lease. The active delegated token ID fences older turns. Each delegated call is bound to the parent credential, owner, conversation, action and parsed arguments. A short transaction issues a single-use permission. The commerce transaction rechecks it before work. Delegation expires with its parent or within 60 seconds and is deleted when the turn completes. No connection is held across MCP or model calls. The server uses the private GATEWAY_URL and rejects redirects.
- `apps/agent/planner.ts` extracts hard constraints first. When enabled, Gemini can propose a typed read-only search through the Vercel AI SDK. A provider failure uses the local grammar. The controller chooses actual returned IDs, checks current cart versions and invokes only registered tools. Approval is deterministic and requires a separate matching reference. A changed request invalidates the previous approval. Pending high-value challenges rotate the visible reference. Unknown verbs, unsupported allergens and ambiguous messages can require manual selection. No model receives raw restaurant descriptions, order approval tokens or the stored profile address.

## Commerce invariants

The seeded is_open field governs availability. Travel is ceil(Haversine kilometres × 60 / 25), plus the slowest line's prep time. Costs are integer rupees with no fees, matching every supplied price. The system checks the whole projected total including quantity. A profile budget is a ceiling. Cart exclusions accumulate and narrower dietary rules prevail until clear or checkout. Vegetarian excludes eggs, Jain also requires the Jain flag and eggetarian admits eggs. The catalogue has no cross-contact guarantees. Spice 0 is valid. Mild means at most 2 and spicy means at least 4. A lighter lunch uses mildness as a proxy.

Discovery checks every filter on one candidate before grouping. Hybrid rank can reorder eligible matches. Structured sorting uses dish rating, venue rating, shorter ETA, lower price and ID. Cart writes recalculate from PostgreSQL under lock and take shared catalogue locks. A valid preview is scoped to its owner and source and expires after five minutes. The placement transaction validates again, conditionally consumes the preview, creates the order, clears the cart and stores a keyed receipt. A high-value first challenge commits without creating an order. Receipts are checked before consumption on a retry. After an uncertain response use the original key or read history. Do not retry an unkeyed write.

Every order stores its own offset schedule. DB time selects PLACED at 0s, ACCEPTED at 10s, PREPARING at 25s, OUT_FOR_DELIVERY at 55s and DELIVERED at 90s. A conditional cancellation before 25 seconds suppresses later events. History survives disconnects. EventSource receives snapshots during a bounded polling window and reconnects automatically. After three consecutive SSE errors the browser polls every five seconds. With memory enabled and an empty cart, preview_order can quote the most frequently delivered eligible dish among the last ten deliveries. Ties go to the most recent, then dish ID. The most recent quantity is checked against current availability, profile, restrictions and price. Only the preview stores the proposed line. Placement revalidates it against the same cart revision and profile before consumption.

## API map

REST successes generally return data and request_id. Evaluation token, health, no-content, MCP and stream routes have their own shapes. Errors expose a code. Browser account routes require a session. MCP uses a bearer. Browser placement goes through chat.

| Routes | Purpose |
|---|---|
| POST /api/auth/signup, /api/auth/login, /api/auth/logout | Web identity |
| GET, POST /api/auth/tokens and DELETE /api/auth/tokens/{id} | Personal bearer lifecycle |
| GET, PATCH /api/profile | Settings with expected_version |
| POST /api/eval/token | Fresh simulated evaluator identity |
| GET /api/restaurants and /api/restaurants/{id}/menu | Filtered catalogue and eligibility |
| GET /api/cart and POST /api/cart/items | Cart and edits |
| POST /api/orders/preview and /api/orders | External bearer approval flow |
| GET /api/orders and /api/orders/{id} | Owned history and tracking |
| POST /api/orders/{id}/cancel and GET /api/orders/{id}/events | Cancellation and SSE |
| POST /api/chat and GET /api/chat/{id} | Stream a turn or read latest 20 saved turns |
| GET /api/health and /api/cron/cleanup | Readiness and protected cleanup |

## State, safety and recovery

Drizzle applies migrations 001 through 004. Checkout keeps the profile, city-specific cart lines and constraints under one account revision lock. A cart change in any city invalidates outstanding personal approvals. Checkout includes the detected city in preview fingerprints, keyed receipts and order snapshots. Identity edits the profile and invalidates approvals under the same lock as Cart. Catalogue data lives in its own schema on the same PostgreSQL primary. Shared locks on the quoted dishes and restaurants protect placement from concurrent changes. The fingerprint includes PostgreSQL row versions. The API uses whole rupees and the database also records integer paise. The transaction writes the order snapshot, line items, receipt and outbox together for a keyed placement. Order forwards checkout mutations to Cart. No broker or model call occurs in that transaction.

Identity resolves `effective_city` from the verified coordinates on each request. A supported city centre provides coordinates for delivery estimates and weather. Sessions and profiles expose `location_source: "detected"` and a null city match outside the service area. Personal tokens follow the request location. Each short-lived delegate inherits its chat turn’s verified city, including on internal calls without geo headers. Group invites require the restaurant to be in the caller’s city.

LangGraph uses a PostgresSaver thread per user and conversation. Each conversation and turn replay is bound to a single detected city. It checkpoints selected IDs, rules, version and pending approval reference. The interrupted nodes check a new turn, identity, conversation and pending reference before placement. Detailed conversation state and response events live in agent.chats and agent.turns. Replaying a completed turn returns its recorded events. Checkout receipts and preview uniqueness fence side effects. A failed or interrupted request may require a cart or history refresh. SSE reports tool activity as it happens and streams the validated response text after the turn. The model proposes filters only.

The worker leases outbox rows with SKIP LOCKED, publishes persistent mandatory messages with confirms and marks only the matching claim sent. Failed handoffs back off and eventually set a dead flag. RabbitMQ routes failed consumer attempts through TTL retry queues. A successful handoff or confirmed retry is acknowledged. Malformed or repeatedly failing messages go to the dead queue. Cart applies inbox IDs and due order events in one transaction. A periodic sweep catches up after downtime. Tracking derives history from the stored schedule and database clock, so a stopped worker cannot delay delivery or extend the cancellation window.

## Search and availability

The seed indexes sanitized dish names and cuisines. The local 256-dimensional twiggy-subword-v1 model hashes words and trigrams. PostgreSQL combines full-text and cosine ranks with reciprocal rank fusion. It scans the city subset and breaks ties deterministically. A missing vector extension or failed retrieval falls back to structured search. Redis caches ranks for 90 seconds. Eligibility always comes from current database rows and the shared policy. This approach measures lexical similarity and has limited synonym coverage.

Redis also holds rate counters and short stream leases. A configured rate store outage fails closed. With Redis omitted locally, PostgreSQL supplies rate counters. Model budgeting reserves an estimate and requires an independent provider quota. Cleanup expires old tokens, unused previews, receipts, turn bodies and temporary evaluator users. Define retention for normal accounts, graph checkpoints, inbox and outbox rows before using real data. See [deployment instructions](DEPLOYMENT.md) for permissions, readiness, queue handling and rollback.

## Walkthrough

Start with the Bengaluru example in README, show the separate preview and confirm steps, then watch tracking. Use the SDK control tests to demonstrate stale approvals, isolation and second confirmation. Open the per-case report and compare the unavailable restaurant in sample #6 against the eight direct menu controls. Finish by demonstrating the chicken biryani regression and explaining why a third-party client still has to ask its own user for approval.
