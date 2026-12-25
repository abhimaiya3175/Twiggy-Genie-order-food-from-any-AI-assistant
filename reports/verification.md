# Verification of 457791b

The 25 December 2026 run used simulated orders and the deterministic fallback. No Gemini requests were made. Provider pricing, hosted infrastructure cost and model quality remain unmeasured.

| Environment | Checks and results |
| --- | --- |
| Local Windows, production Next.js build, native PostgreSQL 17 | Lint, types, configuration, dataset audit, repeat migration and seed, six database role checks and build passed. The eight-tool SDK smoke, Inspector discovery, 21 Vitest tests and both Playwright journeys passed. Native PostgreSQL used structured search and local rate counters. |
| [GitHub Actions 51780268888](https://github.com/abhimaiya3175/Twiggy-Genie-order-food-from-any-AI-assistant/actions/runs/51780268888) | Linux with Compose PostgreSQL and pgvector, Redis and RabbitMQ. Second seed changed zero restaurants, dishes, search documents or vectors. Inspector, all 21 tests and both browser journeys passed. The worker delivered a confirmed event to the inbox. The production dependency audit and basic secret check passed. |
| Neon development branch, local services | Verified 120 restaurants, 3,000 dishes and 3,000 populated 256-dimensional vectors. The web proxy and SDK smoke exercised the evaluator token, denied an unauthenticated request, rejected an allergen conflict and performed a simulated order through cancellation. This used a shared preview connection. |

## Intent results

Both full runs recorded 34 successes in 40 supplied cases, 17 completed simulated orders, 3.125 mean calls and zero observed violations. Cases 5, 6, 15, 20, 29 and 34 stayed in the denominator. They require unavailable restaurants or dishes, and case 5 also conflicts with its budget. No other cases failed or errored. Mean chat latency was 153.3 ms locally and 125.9 ms in Actions. The local [summary](summary.md) and [case records](cases.jsonl) give the latency distribution and individual outcomes.

## Retrieval and limits

The [Neon retrieval run](retrieval.json) returned the labeled dish in the first five results on 5/5 exact-name queries. Mean retrieval time was 147.2 ms including remote database round trips. The Compose run also returned 5/5 with a mean of 7.1 ms. These small checks do not assess synonyms or multilingual recall. Local word and trigram features incurred no embedding API charges.

Tests simulate a failed handoff and worker downtime using a failing publisher or mocked acknowledgments, reprocessing the event and advancing a test order's recorded placement time. They also verify persisted effects with a live broker in CI. Extended network outages, full process crash injection, hosted role separation, real Gemini, Railway and Vercel deployments and rollback remain unverified. Follow the [release guide](../DEPLOYMENT.md) for those checks.
