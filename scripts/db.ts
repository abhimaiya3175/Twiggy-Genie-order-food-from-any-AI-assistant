import { readFileSync, existsSync as readFileExists } from "node:fs";
import { parse } from "csv-parse/sync";
import assert from "node:assert/strict";
import { indexMenu } from "../apps/catalogue/retrieval";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import { Pool } from "pg";
import { digest } from "../lib/db";
import { z } from "zod";
import { dishSchema, restaurantSchema } from "../lib/schema";
const file = readFileExists(".env.twiggy-test") ? ".env.twiggy-test" : ".env";
if (
  !process.env.DATABASE_URL &&
  !process.env.DIRECT_DATABASE_URL &&
  readFileExists(file)
)
  process.loadEnvFile(file);
const mode = process.argv[2];
const dir = "1797832421911-twiggy_genie_v1/twiggy_genie_v1/";
const read = (file: string) => readFileSync(dir + file, "utf8");
function audit() {
  for (const line of readFileSync("scripts/manifest", "utf8")
    .trim()
    .split("\n")) {
    const [hash, file] = line.split(/\s+/);
    const data = read(file);
    assert.equal(
      digest(file.endsWith(".csv") ? data.replace(/\r?\n/g, "\r\n") : data),
      hash,
      file,
    );
  }
  const rows = (name: string, count: number) => {
    const list = JSON.parse(read(name + ".json"));
    const csv = parse(read(name + ".csv"), { columns: true });
    assert.equal(csv.length, count);
    assert.equal(list.length, count);
    return Array.from({ length: count }, (_, i) => {
      const row = list[i],
        raw = csv[i] as Record<string, unknown>;
      for (const [key, value] of Object.entries(row)) {
        const v = raw[key] as string;
        if (typeof value === "boolean") {
          assert.match(v, /^(True|False)$/);
          raw[key] = v === "True";
        }
        if (typeof value === "number") raw[key] = Number(v);
        if (Array.isArray(value)) raw[key] = v ? v.split(";") : [];
      }
      assert.deepEqual(raw, row);
      assert.equal(
        row.id,
        name[0].toUpperCase() +
          String(i + 1).padStart(String(count).length, "0"),
      );
      return row;
    });
  };
  const restaurants = rows("restaurants", 120).map((r) =>
    restaurantSchema.parse({ ...r, restaurant_id: r.id }),
  );
  const dishes = rows("dishes", 3000).map((d) =>
    dishSchema.omit({ eta_minutes: true }).parse({ ...d, dish_id: d.id }),
  );
  for (const r of restaurants)
    assert.equal(
      dishes.filter((d) => d.restaurant_id === r.restaurant_id).length,
      25,
    );
  z.array(
    z.object({
      id: z.number(),
      text: z.string(),
      profile: z.object({}),
      expect: z.object({}),
    }),
  )
    .length(40)
    .parse(JSON.parse(read("intents.json")));
  console.log(
    "Verified all six inputs, 120 restaurants, 3000 dishes, 40 intents",
  );
  return { restaurants, dishes };
}
const data = mode === "migrate" ? null : audit();
if (mode !== "audit") {
  const pool = new Pool({
    connectionString:
      process.env.DIRECT_DATABASE_URL ||
      process.env.DATABASE_URL_UNPOOLED ||
      process.env.DATABASE_URL,
  });
  const db = await pool.connect();
  try {
    await db.query("select pg_advisory_lock(72983)");
    if (!data) {
      await migrate(drizzle(db), { migrationsFolder: "migrations" });
      await new PostgresSaver(pool, undefined, { schema: "agent" }).setup();
      console.log("Drizzle migrations and LangGraph setup complete");
    }
    await db.query("begin");
    await db.query("select pg_advisory_xact_lock(72983)");
    if (data) {
      for (const [table, list, key] of [
        ["restaurants", data.restaurants, "restaurant_id"],
        ["dishes", data.dishes, "dish_id"],
      ] as const) {
        const dish = table === "dishes";
        if (dish)
          assert.equal(
            (
              await db.query(
                `select id from dishes join jsonb_array_elements($1) x on id=x->>'dish_id' where rid<>x->>'restaurant_id'`,
                [JSON.stringify(list)],
              )
            ).rowCount,
            0,
          );
        const result = await db.query(
          `insert into catalogue.${table} ${dish ? "(id,rid,info)" : "(id,info)"} select x->>'${key}',${dish ? "x->>'restaurant_id'," : ""}x from jsonb_array_elements($1) x on conflict(id) do update set info=excluded.info where ${table}.info<>excluded.info`,
          [JSON.stringify(list)],
        );
        assert.equal(
          Number(
            (await db.query("select count(*) from " + table)).rows[0].count,
          ),
          list.length,
        );
        console.log(table, result.rowCount, "changed");
      }
      await indexMenu(db);
    }
    await db.query("commit");
  } finally {
    db.release(true);
    await pool.end();
  }
}
