import { execute } from "../cart/checkout";
import type { Packet } from "../../packages/sdk";
import { tx } from "../../lib/db";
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
  const city = a.effective_city;
  if (query && city)
    ranks = await cachedRanks(query, city, () =>
      tx((db) => ranked(db, query, city)),
    ).catch(() => new Map<string, number>());
  return execute(a, tool, p.args, ranks);
}
