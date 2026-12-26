import { trace } from "../observability";
import { z } from "zod";
import { check, Failure, origin } from "../../lib/db";
export function fail(e: unknown) {
  const error =
    e instanceof Failure
      ? e
      : e instanceof z.ZodError || e instanceof SyntaxError
        ? new Failure("INVALID_INPUT", 422)
        : new Failure("INTERNAL_ERROR", 500);
  if (error.status === 500)
    console.error("Request failed", e instanceof Error ? e.name : "unknown");
  return Response.json(
    {
      code: error.code,
      error: {
        code: error.code,
        message: error.code.replaceAll("_", " "),
        retryable: error.status === 503 || error.status === 429,
      },
      request_id: trace(),
    },
    {
      status: error.status,
      headers:
        error.status === 401
          ? { "WWW-Authenticate": 'Bearer realm="twiggy"' }
          : error.status === 429
            ? { "Retry-After": "60" }
            : {},
    },
  );
}
export const maxAudioBytes = 5 * 1024 * 1024;
export const voiceBodyLimit = 4 * Math.ceil(maxAudioBytes / 3) + 1024;
export async function bounded(req: Request, limit = 65536) {
  check(
    req.headers.get("content-type")?.split(";")[0].trim() ===
      "application/json",
    "JSON_REQUIRED",
    415,
  );
  const reader = req.body?.getReader();
  check(reader, "BODY_REQUIRED", 400);
  let size = 0;
  const chunks = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      throw new Failure("TOO_LARGE", 413);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}
export function trusted(req: Request, mcp = false) {
  const from = req.headers.get("origin");
  check(
    from === null ||
      from === origin() ||
      (mcp &&
        from !== "null" &&
        process.env.MCP_ALLOWED_ORIGINS?.split(",").includes(from)),
    "ORIGIN",
    403,
  );
  if (!mcp)
    check(req.headers.get("sec-fetch-site") !== "cross-site", "ORIGIN", 403);
  return from;
}
export function stream(
  fn: (
    emit: (event: string, data: unknown, id?: number) => void,
    closed: () => boolean,
  ) => Promise<void>,
) {
  let stop = false;
  return new Response(
    new ReadableStream({
      async start(controller) {
        const emit = (event: string, data: unknown, id?: number) => {
          if (!stop)
            controller.enqueue(
              new TextEncoder().encode(
                (id ? "id: " + id + "\n" : "") +
                  "event: " +
                  event +
                  "\ndata: " +
                  JSON.stringify(data) +
                  "\n\n",
              ),
            );
        };
        try {
          await fn(emit, () => stop);
        } catch {
          emit("failure", { code: "STREAM_INTERRUPTED" });
        } finally {
          if (!stop) controller.close();
        }
      },
      cancel() {
        stop = true;
      },
    }),
    {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no",
      },
    },
  );
}
