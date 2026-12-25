# Twiggy architecture

## Request flow

```mermaid
flowchart LR
    Browser -->|Session and SSE| API[Next.js API]
    API --> Chat[Genie controller]
    Chat -->|Read-only proposal| Model[AI SDK and Gemini]
    Chat -->|Scoped bearer| MCP[Streamable HTTP /mcp]
    External[External assistant] -->|User bearer| MCP
    MCP --> Commerce
    API --> Commerce
    Commerce --> PG[(PostgreSQL)]
```

For example, a Bengaluru request for two dosas from Sweet Corner 85 with a ₹599 limit matches both the venue and dish on the server. The controller keeps the requested servings, cart version and restrictions with the choices. Selecting a choice uses a versioned edit, then returns an itemized preview. Only a later approval with the corresponding reference can place it. The client discards old choices and receives cart updates on focus, by a same-origin tab notification or every 15 seconds while visible.

The Next.js App Router serves a React client, a JSON/SSE API in `app/api/[...route]` and the separate Node endpoint `app/mcp`. The web assistant connects back over HTTP with the official MCP SDK client. Both REST and MCP invoke `lib/commerce.ts`. No app process retains a user singleton, timer-driven order worker or authoritative in-memory cart.

- `lib/schema.ts` defines strict tool arguments, response projections and fixed city centres. `scripts/db.ts` validates the original six inputs and compares CSV values against JSON. The checkout has LF CSV files. Hash verification reconstructs the manifest's CRLF representation in memory. The files remain untouched. Restaurant descriptions are discarded at import. Only the evaluator reads sample prompts and expectations.
- `migrations/001.sql` uses relational keys and JSONB for profiles, cart lines, rules, tool receipts, turn events and immutable order snapshots. Single-user writes take a user row lock. The database enforces a single live preview per user, unique order per preview, unique order per user and cart revision, and unique keyed operation per user. Stable sorts and a digest of the current quote, profile revision and restrictions detect stale approvals. The seed takes an advisory lock and rejects reassignment and silent deletes.
- `lib/auth.ts` hashes passwords with salted scrypt and stores only digests of opaque random tokens. Sessions last seven days, personal tokens 30 days, evaluation tokens one day. Browser cookies are HttpOnly, SameSite Strict and Secure with HTTPS. Origin checks, JSON content types and fetch metadata protect browser writes. Mixed credentials fail. Identity comes from the credential on every read or write. The system has no production payment path.
- `lib/chat.ts` serializes turns with a 60-second lease. The active delegated token ID fences older turns. Each delegated call is bound to the parent credential, owner, conversation, action and parsed arguments. A short transaction issues a single-use permission. The commerce transaction rechecks it before work. Delegation expires with its parent or within 60 seconds and is deleted when the turn completes. No connection is held across MCP or model calls. The server uses VERCEL_URL or configured APP_ORIGIN and rejects redirects.
- `lib/planner.ts` extracts hard constraints first. When enabled, Gemini can propose a typed read-only search through the Vercel AI SDK. A provider failure uses the local grammar. The controller chooses actual returned IDs, checks current cart versions and invokes only registered tools. Approval is deterministic and requires a separate matching reference. A changed request invalidates the previous approval. Pending high-value challenges rotate the visible reference. Unknown verbs, unsupported allergens and ambiguous messages can require manual selection. No model receives raw restaurant descriptions, order approval tokens or the stored profile address.

## Commerce invariants

The seeded is_open field governs availability. Travel is ceil(Haversine kilometres × 60 / 25), plus the slowest line's prep time. Costs are integer rupees with no fees, matching every supplied price. The system checks the whole projected total including quantity. A profile budget is a ceiling. Cart exclusions accumulate and narrower dietary rules prevail until clear or checkout. Vegetarian excludes eggs, Jain also requires the Jain flag and eggetarian admits eggs. The catalogue has no cross-contact guarantees. Spice 0 is valid. Mild means at most 2 and spicy means at least 4. A lighter lunch uses mildness as a proxy.

Discovery checks every filter on one candidate before grouping. Results prioritize dish rating, venue rating, shorter ETA, lower price and ID. Cart writes recalculate from PostgreSQL under lock and take shared catalogue locks. A valid preview is scoped to its owner and source and expires after five minutes. The placement transaction validates again, conditionally consumes the preview, creates the order, clears the cart and stores a keyed receipt. A high-value first challenge commits without creating an order. Receipts are checked before consumption on a retry. After an uncertain response use the original key or read history. Do not retry an unkeyed write.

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

## Scope and operational tradeoffs

The implementation uses Next.js 16, Node 24, SDK v2 and TypeScript 5.9 because the installed typescript-eslint rejects TypeScript 7. PostgreSQL JSONB aggregates keep this small catalogue and simulated checkout simple. Money stays in whole rupees throughout. The simulator stores an offset array rather than materializing scheduled event rows. Actor-level row locks also serialize same-user reads. Scale testing, a hosted rollback rehearsal and real provider calibration are outstanding.

Rate counters are shared in PostgreSQL. The model budget reserves an estimate for 8,000 input and 500 output tokens per attempted call, plus a separate call limit. It does not reconcile actual spend. Set a real provider quota. SSE sends current snapshots and does not guarantee replay of every missed transition. Replies stream tool starts and results, cart snapshots, preview data and validated text chunks followed by the complete response. The text chunks are emitted after the turn commits. The model proposes filters and does not generate the checkout text. The template and fallback language coverage is limited. Polling, receipt recovery, history pagination and storage retention are simpler than the full plan. Cleanup removes old turn bodies after seven days, receipts after one day, expired tokens, stale unused previews and up to 500 two-day-old eval accounts per invocation. Normal accounts and orders persist. Use synthetic identities and define a retention policy before handling real customer data.

## Release and recovery

Run the SQL migration with the owner connection before deploying. It backfills cart revisions from existing previews before enforcing uniqueness. The seed job uses the same advisory lock and only writes changed rows. The application runtime uses the pooled URL. The Vercel upload excludes local database files, raw data, secrets and test artifacts. Run the import jobs from the checkout. For rollback, restore the preceding application deployment and repeat smoke checks. The new revision column is required on order inserts, so before rolling back to an older writer, drop the column's NOT NULL constraint or deploy a compatible writer. Preserve the stored orders and unique index. A hosted rollback has not been rehearsed.

## Walkthrough

Start with the Bengaluru example in README, show the separate preview and confirm steps, then watch tracking. Use the SDK control tests to demonstrate stale approvals, isolation and second confirmation. Open the per-case report and compare the unavailable restaurant in sample #6 against the eight direct menu controls. Finish by demonstrating the chicken biryani regression and explaining why a third-party client still has to ask its own user for approval.
