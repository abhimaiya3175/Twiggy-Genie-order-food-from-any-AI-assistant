import { afterEach, expect, it, vi } from "vitest";
import { generateText } from "ai";
import { rate, pool } from "../lib/db";
import { transcribe } from "../apps/agent/voice";
import { maxAudioBytes } from "../lib/http";
import { base, user, request } from "./client";

vi.mock("ai", () => ({ generateText: vi.fn(), tool: vi.fn() }));
vi.mock("../lib/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/db")>()),
  rate: vi.fn(),
  pool: { query: vi.fn() },
}));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});
const signal = new AbortController().signal;
const clip = {
  mediaType: "audio/webm;codecs=opus",
  audio: Buffer.from("mock audio").toString("base64"),
};
function provider(text: string) {
  vi.stubEnv("GOOGLE_GENERATIVE_AI_API_KEY", "test");
  vi.stubEnv("GENIE_MODEL", "test-model");
  vi.stubEnv("DAILY_MODEL_CALL_LIMIT", "42");
  vi.stubEnv("DAILY_MODEL_BUDGET_USD", "1");
  vi.stubEnv(
    "MODEL_PRICING_JSON",
    JSON.stringify({
      model: "test-model",
      input: 1,
      output: 2,
      cached: 0,
      audio: 3,
      date: "2026-12-25",
    }),
  );
  vi.mocked(pool.query).mockResolvedValue({ rowCount: 1 } as never);
  vi.mocked(generateText).mockResolvedValue({
    text,
    finishReason: "stop",
  } as Awaited<ReturnType<typeof generateText>>);
}
it.each(["audio/webm;codecs=opus", "audio/mp4;codecs=mp4a.40.2"])(
  "transcribes %s as a metered file without commerce tools",
  async (mediaType) => {
    const transcript = "2 Jain dosa ₹300 ke andar, bina moongfali";
    provider(transcript);
    expect(await transcribe({ ...clip, mediaType }, signal)).toEqual({
      transcript,
    });
    expect(rate).toHaveBeenCalledWith("daily-model", 42, 86400);
    expect(pool.query).toHaveBeenCalledWith(
      expect.stringContaining("ops.spend_days"),
      [expect.any(Number), 1],
    );
    const options = vi.mocked(generateText).mock.calls[0][0];
    expect(options.tools).toBeUndefined();
    expect(options.messages).toEqual([
      {
        role: "user",
        content: [
          {
            type: "file",
            mediaType: mediaType.split(";")[0],
            data: Buffer.from("mock audio"),
          },
        ],
      },
    ]);
    expect(options.system).toContain("Hinglish");
  },
);
it("rejects empty, malformed or oversized input and unsupported media before inference", async () => {
  provider("yes");
  for (const input of [
    { ...clip, audio: "" },
    { ...clip, audio: "!@#" },
    { ...clip, mediaType: "video/webm" },
    { ...clip, audio: Buffer.alloc(maxAudioBytes + 1).toString("base64") },
  ]) {
    await expect(transcribe(input, signal)).rejects.toThrow();
  }
  expect(generateText).not.toHaveBeenCalled();
});
it("fails closed on exhausted provider budgets, silence, truncation and provider errors", async () => {
  provider("[EMPTY]");
  vi.mocked(pool.query).mockResolvedValueOnce({ rowCount: 0 } as never);
  await expect(transcribe(clip, signal)).rejects.toMatchObject({
    code: "MODEL_LIMIT",
  });
  expect(generateText).not.toHaveBeenCalled();
  await expect(transcribe(clip, signal)).rejects.toMatchObject({
    code: "NO_SPEECH",
  });
  vi.mocked(generateText).mockResolvedValueOnce({
    text: "yes",
    finishReason: "length",
  } as Awaited<ReturnType<typeof generateText>>);
  await expect(transcribe(clip, signal)).rejects.toMatchObject({
    code: "TRANSCRIPTION_INCOMPLETE",
  });
  vi.mocked(generateText).mockRejectedValueOnce(
    new Error("private upstream details"),
  );
  await expect(transcribe(clip, signal)).rejects.toMatchObject({
    code: "TRANSCRIPTION_FAILED",
  });
});
it("authenticates the voice route and allows a normal 30s recording through both body limits without model access", async () => {
  const token = await user();
  expect((await request("voice/transcribe", undefined, clip)).status).toBe(401);
  const large = { ...clip, audio: Buffer.alloc(600000).toString("base64") };
  expect((await request("chat", token, large)).status).toBe(413);
  expect(
    (
      await request("voice/transcribe", token, {
        ...clip,
        mediaType: "text/plain",
      })
    ).status,
  ).toBe(422);
  if (!process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
    expect((await request("voice/transcribe", token, large)).data.code).toBe(
      "VOICE_UNAVAILABLE",
    );
  }
  expect(
    (
      await fetch(base + "/api/voice/transcribe", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer " + token,
        },
        body: JSON.stringify({
          ...clip,
          audio: Buffer.alloc(maxAudioBytes + 1).toString("base64"),
        }),
      })
    ).status,
  ).toBe(413);
  expect((await request("orders", token)).data.orders).toEqual([]);
}, 20000);
