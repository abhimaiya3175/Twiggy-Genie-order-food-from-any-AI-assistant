import { execute } from "../cart/checkout";
import type { Packet } from "../../packages/sdk";
import { pool, tx } from "../../lib/db";
import { inputs } from "../../lib/schema";
import { cachedRanks, ranked } from "./retrieval";
export async function catalogueTool(p: Packet) {
  const a = p.actor!,
    tool = p.tool!;
  const query =
    tool === "search_restaurants"
      ? inputs.search_restaurants.parse(p.args).query
      : inputs.get_menu.parse(p.args).filters?.query;
  let ranks = new Map<string, number>();
  if (query) {
    const { rows } = await pool.query(
      "select profile->>'city' city from checkout.users where id=$1",
      [a.uid],
    );
    if (rows.length)
      ranks = await cachedRanks(query, rows[0].city, () =>
        tx((db) => ranked(db, query, rows[0].city)),
      ).catch(() => new Map<string, number>());
  }
  return execute(a, tool, p.args, ranks);
}
