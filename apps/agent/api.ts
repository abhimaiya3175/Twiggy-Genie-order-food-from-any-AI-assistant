import { z } from "zod";
import type { Actor } from "../../lib/auth";
import { bounded, trusted, voiceBodyLimit } from "../../lib/http";
import { transcribe } from "./voice";
import { rate, Failure, check, pool } from "../../lib/db";
import { chat } from "./chat";
import { requireService } from "../../packages/domain/location";
export async function handle(req: Request, request_id: string, a: Actor) {
  requireService(a.service_available);
  const url = new URL(req.url),
    path = url.pathname.slice(5),
    method = req.method,
    route = method + " " + path;
  const ok = (data: unknown, status = 200, headers = {}) =>
    Response.json({ data, request_id }, { status, headers });
  trusted(req);
  if (route === "POST voice/transcribe") {
    check(a.kind === "session" || a.kind === "eval", "FORBIDDEN", 403);
    await rate("voice:" + a.uid, 10);
    const body = JSON.parse(await bounded(req, voiceBodyLimit));
    return Response.json(await transcribe(body, req.signal));
  }
  const body = ["POST", "PATCH"].includes(method)
    ? z.record(z.string(), z.unknown()).parse(JSON.parse(await bounded(req)))
    : {};
  const uid = a.uid;
  if (path === "chat" || path.startsWith("chat/")) {
    check(a.kind !== "personal", "FORBIDDEN", 403);
    if (route === "POST chat") {
      await rate("chat" + uid, 20);
      return chat(a, body);
    }
    if (method === "GET") {
      const id = z.uuid().parse(path.split("/")[1]);
      const rows = await pool.query(
        "select id,events from agent.turns where chat=$1 and uid=$2 and exists(select 1 from agent.chats where id=$1 and uid=$2 and state->>'effective_city'=$3) order by created desc limit 20",
        [id, uid, a.effective_city],
      );
      check(rows.rowCount, "NOT_FOUND", 404);
      return ok({
        conversation_id: id,
        sessionId: id,
        turns: rows.rows.reverse(),
        next_cursor: null,
      });
    }
  }
  throw new Failure("NOT_FOUND", 404);
}
