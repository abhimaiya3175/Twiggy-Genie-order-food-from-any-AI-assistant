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
type Input = {
  uid: string;
  conversation: string;
  turn: string;
  approve: boolean;
  ref?: string;
  intent: string;
};
export async function orchestrate(
  x: Input,
  run: () => Promise<string>,
  snapshot: () => Partial<Snapshot>,
) {
  const config = { configurable: { thread_id: x.uid + "/" + x.conversation } };
  let reply = "";
  const act = async () => {
    try {
      reply = await run();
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
    .addNode("tools", act)
    .addNode("track", act)
    .addNode("approval", gate)
    .addNode("secondApproval", gate)
    .addNode("place", act)
    .addEdge(START, "parse")
    .addConditionalEdges("parse", (s) =>
      s.intent === "track" ? "track" : "tools",
    )
    .addConditionalEdges("tools", after)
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
