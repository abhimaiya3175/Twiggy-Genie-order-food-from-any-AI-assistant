import type { PoolClient } from "pg";
import { createHash } from "node:crypto";
import { cache } from "../../packages/database/cache";
export const model = "twiggy-subword-v1";
export const dimensions = 256;
const enabled = () =>
  process.env.EMBEDDING_MODEL !== "off" &&
  (!process.env.EMBEDDING_MODEL || process.env.EMBEDDING_MODEL === model) &&
  Number(process.env.EMBEDDING_DIMENSIONS || 256) === dimensions;
// Local signed feature hashing. Include whole words alongside character trigrams.
export function embed(input: string) {
  const v = Array<number>(dimensions).fill(0);
  for (const word of input.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
    const padded = "^" + word + "$";
    for (const feature of [
      word,
      ...Array.from({ length: word.length }, (_, i) => padded.slice(i, i + 3)),
    ]) {
      const bytes = createHash("sha256").update(feature).digest();
      v[bytes[0]] += (bytes[1] & 1 ? 1 : -1) * (feature === word ? 3 : 1);
    }
  }
  return JSON.stringify(v);
}
export async function indexMenu(db: PoolClient) {
  const result =
    await db.query(`insert into catalogue.retrieval_documents(dish_id,document)
 select d.id,concat_ws(' ',d.info->>'name',r.info->>'cuisine') from catalogue.dishes d join catalogue.restaurants r on r.id=d.rid
 on conflict(dish_id) do update set document=excluded.document,model=null where retrieval_documents.document<>excluded.document`);
  const vector = (
    await db.query(
      "select exists(select from information_schema.columns where table_schema='catalogue' and table_name='retrieval_documents' and column_name='embedding') ok",
    )
  ).rows[0].ok;
  let count = 0;
  if (vector && enabled()) {
    const { rows } = await db.query(
      "select dish_id,document from catalogue.retrieval_documents where model is distinct from $1 or dimensions<>256 or embedding is null",
      [model],
    );
    for (let i = 0; i < rows.length; i += 150) {
      const batch = rows
        .slice(i, i + 150)
        .map((r) => ({ id: r.dish_id, v: embed(r.document) }));
      await db.query(
        `update catalogue.retrieval_documents set embedding=x.v::vector,model=$1,dimensions=256,index_version=1 from jsonb_to_recordset($2) as x(id text,v text) where dish_id=x.id`,
        [model, JSON.stringify(batch)],
      );
      count += batch.length;
    }
  }
  console.log(
    "Search documents changed",
    result.rowCount,
    "vector support",
    vector,
    "vectors indexed",
    count,
  );
}
export async function ranked(db: PoolClient, query: string, city: string) {
  const ranks = new Map<string, number>();
  if (!enabled() || !query || /\b[dr]\d{3,4}\b/i.test(query)) return ranks;
  await db.query("savepoint retrieval");
  try {
    const { rows } = await db.query(
      `with docs as materialized (
 select doc.* from catalogue.retrieval_documents doc join catalogue.dishes d on doc.dish_id=d.id join catalogue.restaurants r on r.id=d.rid
 where r.info->>'city'=$3 and doc.model=$4 and doc.index_version=1 and doc.dimensions=256
 ), lexical as (select dish_id,row_number() over(order by ts_rank_cd(terms,plainto_tsquery('simple',$1)) desc,dish_id) n from docs where terms @@ plainto_tsquery('simple',$1) order by n limit 100),
 semantic as (select dish_id,row_number() over(order by embedding <=> $2::vector,dish_id) n from docs order by n limit 100)
 select dish_id,sum(1.0/(60+n)) score from (select * from lexical union all select * from semantic) fused group by dish_id order by score desc,dish_id`,
      [query, embed(query), city, model],
    );
    for (const r of rows) ranks.set(r.dish_id, Number(r.score));
  } catch {
    await db.query("rollback to savepoint retrieval");
  } finally {
    await db.query("release savepoint retrieval");
  }
  return ranks;
}
export async function cachedRanks(
  query: string,
  city: string,
  load: () => Promise<Map<string, number>>,
) {
  const redis = cache();
  if (!redis || !query || !enabled()) return load();
  const key =
    "rrf:" +
    model +
    ":" +
    createHash("sha256")
      .update(city + "/" + query)
      .digest("hex");
  try {
    const data = await redis.get(key);
    if (data) return new Map<string, number>(JSON.parse(data));
  } catch {
    /* A cache miss cannot change eligibility. */
  }
  const result = await load();
  if (result.size)
    await redis.set(key, JSON.stringify([...result]), "EX", 90).catch(() => {});
  return result;
}
