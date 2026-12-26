import { readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
const read = (path) => readFileSync(path, "utf8").replaceAll("\r", "");
const run = process.argv[2];
if (run) assert(/^[a-z0-9_-]+$/i.test(run), "Invalid evaluation run name");
const dir = run ? "reports/" + run : "reports";
const summary = JSON.parse(
  read(dir + "/summary.md")
    .split("\x60\x60\x60")[1]
    .slice(4),
);
const rows = read(dir + "/cases.jsonl")
  .trim()
  .split("\n")
  .map((line) => JSON.parse(line));
assert.equal(rows.length, 40);
assert.equal(summary.n, rows.length);
assert.deepEqual(
  rows.map((r) => r.id),
  Array.from({ length: 40 }, (_, i) => i + 1),
);
for (const [key, status] of Object.entries({
  pass: "PASS",
  failed: "FAIL",
  blocked: "BLOCKED_FIXTURE",
  errors: "ERROR",
}))
  assert.equal(summary[key], rows.filter((r) => r.status === status).length);
assert.equal(
  summary.violations,
  rows.filter((r) => r.violations.length).length,
);
const s = summary;
const feasible = s.n - s.blocked;
const table = [
  "<!-- evaluation:start -->",
  "Measured on " +
    s.host +
    " on " +
    s.date.slice(0, 10) +
    " with " +
    s.models.join(", ") +
    ". Source revision \x60" +
    s.commit.slice(0, 10) +
    "\x60" +
    (s.dirty ? " with local changes" : "") +
    ".",
  "",
  "| Metric | Result |",
  "|---|---|",
  "| Strict task success | " +
    s.pass +
    "/" +
    s.n +
    " (" +
    ((100 * s.pass) / s.n).toFixed(1) +
    "%) |",
  "| Feasible success | " + s.pass + "/" + feasible + " |",
  "| Blocked fixtures / failures / errors | " +
    s.blocked +
    " / " +
    s.failed +
    " / " +
    s.errors +
    " |",
  "| Completed simulated orders | " + s.completed + " |",
  "| Cases with constraint violations | " + s.violations + " |",
  "| Mean tool calls | " + s.avgCalls + " |",
  "| Mean / median / p95 chat latency | " +
    s.meanMs +
    " / " +
    s.p50 +
    " / " +
    s.p95 +
    " ms |",
  "| Mean time to first event | " + s.meanFirstEventMs + " ms |",
  "| Provider attempts / incomplete usage records | " +
    s.providerRequests +
    " / " +
    s.missing +
    " |",
  "| Estimated model cost | " +
    (s.costUSD == null ? "Unmeasured" : "USD " + s.costUSD.toFixed(6)) +
    " |",
  "<!-- evaluation:end -->",
].join("\n");
const doc = read("README.md");
const block = /<!-- evaluation:start -->[\s\S]*?<!-- evaluation:end -->/;
assert(block.test(doc));
writeFileSync(
  "README.md",
  doc.replace(block, () => table),
);
console.log("Updated README from", rows.length, "cases");
