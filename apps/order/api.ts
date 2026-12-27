import { z } from "zod";
import type { Actor } from "../../lib/auth";
import { trusted } from "../../lib/http";
import { check, pool, Failure } from "../../lib/db";
import { renderOrder } from "../../lib/commerce";
export async function handle(req: Request, request_id: string, a: Actor) {
  const url = new URL(req.url),
    path = url.pathname.slice(5),
    method = req.method,
    route = method + " " + path;
  const ok = (data: unknown, status = 200, headers = {}) =>
    Response.json({ data, request_id }, { status, headers });
  trusted(req);
  const uid = a.uid;
  const params: Record<string, unknown> = {};
  for (const [k, v] of url.searchParams) {
    check(
      !Object.hasOwn(params, k) && /^[a-z_]+$/.test(k),
      "INVALID_QUERY",
      422,
    );
    params[k] = [
      "limit",
      "offset",
      "quantity",
      "max_total",
      "max_eta_minutes",
      "min_rating",
      "min_dish_rating",
      "min_price",
      "max_price",
      "max_spice",
      "min_spice",
    ].includes(k)
      ? Number(v)
      : k === "veg"
        ? z.stringbool().parse(v)
        : k === "exclude_allergens"
          ? v.split(",")
          : v;
  }
  if (route === "GET orders") {
    const { limit, cursor } = z
      .strictObject({
        limit: z.int().min(1).max(25).default(10),
        cursor: z.uuid().optional(),
      })
      .parse(params);
    const rows = (
      await pool.query(
        `select *,clock_timestamp() stamp from checkout.orders where uid=$1 and snapshot->>'city'=$4 and ($2::uuid is null or (placed,id)<(select placed,id from checkout.orders where uid=$1 and snapshot->>'city'=$4 and id=$2)) order by placed desc,id desc limit $3`,
        [uid, cursor, limit + 1, a.effective_city],
      )
    ).rows;
    return ok({
      orders: rows.slice(0, limit).map(renderOrder),
      next_cursor: rows.length > limit ? rows[limit - 1].id : null,
    });
  }
  throw new Failure("NOT_FOUND", 404);
}
