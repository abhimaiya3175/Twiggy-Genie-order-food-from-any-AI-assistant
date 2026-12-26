import {
  Annotation,
  Command,
  END,
  interrupt,
  START,
  StateGraph,
} from "@langchain/langgraph";
import { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import { pool, check, Failure } from "../../lib/db";
import type { Rules } from "../../lib/schema";
const saver = new PostgresSaver(pool, undefined, { schema: "agent" });
const graphState = Annotation.Root({
  uid: Annotation<string>(),
  conversation: Annotation<string>(),
  turn: Annotation<string>(),
  version: Annotation<number>(),
  selected: Annotation<string[]>(),
  rules: Annotation<Rules>(),
  ref: Annotation<string | null>(),
  second: Annotation<boolean>(),
  intent: Annotation<string>(),
});
type Snapshot = typeof graphState.State;
export type Route = "request" | "track" | "preferences" | "advice";
type Input = {
  uid: string;
  conversation: string;
  turn: string;
  approve: boolean;
  ref?: string;
  intent: Route;
};
// Only the current turn owns the validated write and its idempotency key.
export type TurnResult = string | { edit: () => Promise<number | null> };
export async function orchestrate(
  x: Input,
  run: (route: Route) => Promise<TurnResult>,
  preview: (version: number) => Promise<string>,
  snapshot: () => Partial<Snapshot>,
) {
  const config = { configurable: { thread_id: x.uid + "/" + x.conversation } };
  let reply = "";
  let edit: (() => Promise<number | null>) | undefined;
  let editedVersion: number | null = null;
  const act = async (route: Route) => {
    try {
      const result = await run(route);
      if (route === "advice" || route === "preferences")
        check(typeof result === "string", "UNEXPECTED_EDIT");
      if (typeof result === "string") reply = result;
      else edit = result.edit;
    } catch (e) {
      if (!(e instanceof Failure && e.code === "SECOND_CONFIRMATION_REQUIRED"))
        throw e;
      reply = "second";
    }
    return { ...snapshot(), turn: x.turn };
  };
  // The interrupted node has no effects. Credentials and message text stay in the live turn closure.
  const gate = (s: Snapshot) => {
    const answer = interrupt({ preview_ref: s.ref, second: s.second });
    check(
      answer === x.turn &&
        x.approve &&
        s.ref === x.ref &&
        s.turn !== x.turn &&
        s.uid === x.uid &&
        s.conversation === x.conversation,
      "STALE_CART",
    );
    return { turn: x.turn };
  };
  const after = (s: Snapshot) =>
    s.ref ? (s.second ? "secondApproval" : "approval") : END;
  const graph = new StateGraph(graphState)
    .addNode("parse", () => ({ intent: x.intent }))
    .addNode("advice", () => act("advice"))
    .addNode("preferences", () => act("preferences"))
    .addNode("tools", () => act("request"))
    .addNode("editCart", async () => {
      check(edit, "INCOMPLETE_TURN");
      editedVersion = await edit();
      if (editedVersion === null) reply = "Cart is empty.";
      return snapshot();
    })
    .addNode("preview", async () => {
      check(editedVersion !== null, "INCOMPLETE_TURN");
      reply = await preview(editedVersion);
      return snapshot();
    })
    .addNode("track", () => act("track"))
    .addNode("approval", gate)
    .addNode("secondApproval", gate)
    .addNode("place", () => act("request"))
    .addEdge(START, "parse")
    .addConditionalEdges("parse", (s) =>
      s.intent === "advice" ||
      s.intent === "preferences" ||
      s.intent === "track"
        ? s.intent
        : "tools",
    )
    .addEdge("advice", END)
    .addEdge("preferences", END)
    .addConditionalEdges("tools", (s) => (edit ? "editCart" : after(s)))
    .addConditionalEdges("editCart", () =>
      editedVersion === null ? END : "preview",
    )
    .addConditionalEdges("preview", after)
    .addConditionalEdges("place", after)
    .addEdge("track", END)
    .addEdge("approval", "place")
    .addEdge("secondApproval", "place")
    .compile({ checkpointer: saver });
  if (x.approve) {
    const saved = await graph.getState(config);
    check(
      saved.values.ref === x.ref &&
        saved.next.some((n) => n === "approval" || n === "secondApproval"),
      "STALE_CART",
    );
    await graph.invoke(new Command({ resume: x.turn }), config);
  } else {
    await graph.invoke(
      {
        uid: x.uid,
        conversation: x.conversation,
        turn: x.turn,
        ref: null,
        second: false,
        selected: [],
        rules: {},
        version: 0,
        intent: x.intent,
      },
      config,
    );
  }
  if (reply === "second") throw new Failure("SECOND_CONFIRMATION_REQUIRED");
  check(reply, "INCOMPLETE_TURN");
  return reply;
}
