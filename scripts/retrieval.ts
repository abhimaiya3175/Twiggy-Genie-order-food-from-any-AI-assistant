import { Pool } from "pg";
import { ranked, model, dimensions } from "../apps/catalogue/retrieval";
import { existsSync, writeFileSync } from "node:fs";
const file = existsSync(".env.twiggy-test") ? ".env.twiggy-test" : ".env";
if (!process.env.DATABASE_URL && existsSync(file)) process.loadEnvFile(file);
const db = new Pool({ connectionString: process.env.DATABASE_URL });
const client = await db.connect();
const results = [];
try {
  await client.query("begin");
  for (const [query, label] of [
    ["mysore masala dosa", "mysore masala dosa"],
    ["rava upma", "rava upma"],
    ["medu vada", "medu vada"],
    ["lemon rice", "lemon rice"],
    ["idli sambar", "idli sambar"],
  ]) {
    const start = performance.now();
    const ids = [...(await ranked(client, query, "Bengaluru")).keys()].slice(
      0,
      5,
    );
    const ms = performance.now() - start;
    const rows = await client.query(
      "select info->>'name' name from catalogue.dishes where id=any($1::text[])",
      [ids],
    );
    results.push({
      query,
      ms,
      hit: rows.rows.some((r) => r.name.toLowerCase().includes(label)),
      candidates: ids.length,
    });
  }
  await client.query("rollback");
} finally {
  client.release();
  await db.end();
}
const report = {
  model,
  dimensions,
  version: 1,
  providerCalls: 0,
  embeddingApiCostUSD: 0,
  computeCostUSD: null,
  meanMs: results.reduce((s, r) => s + r.ms, 0) / results.length,
  hitsAt5: results.filter((r) => r.hit).length,
  results,
};
console.log(report);
if (!results.every((r) => r.candidates > 0))
  throw Error("Vector index unavailable");
writeFileSync("reports/retrieval.json", JSON.stringify(report, null, 2) + "\n");
