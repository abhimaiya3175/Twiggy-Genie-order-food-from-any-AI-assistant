import { cookies } from "next/headers";
import Workspace from "./workspace";
export default async function Home() {
  // Cookie presence is only a boot hint. Identity validates every session.
  return <Workspace hasSession={(await cookies()).has("twiggy")} />;
}
