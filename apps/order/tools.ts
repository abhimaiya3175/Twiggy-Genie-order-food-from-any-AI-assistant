import { rpcData, type Packet } from "../../packages/sdk";
import { execute } from "../cart/checkout";
export function orderTool(p: Packet) {
  if (p.tool === "track_order") return execute(p.actor!, p.tool, p.args);
  return rpcData("cart", {
    action: "tool",
    tool: p.tool,
    actor: p.actor,
    args: p.args,
  });
}
