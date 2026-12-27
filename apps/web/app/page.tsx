import { cookies, headers } from "next/headers";
import { geoHeaders, testHeader } from "../../../packages/sdk/geo-proof";
import Workspace from "./workspace";
export default async function Home() {
  // Cookie presence is only a boot hint. Identity validates every session.
  const incoming = await headers();
  const automaticLocation =
    !!process.env.VERCEL ||
    [...geoHeaders, testHeader].some((key) => incoming.has(key));
  return (
    <Workspace
      hasSession={(await cookies()).has("twiggy")}
      automaticLocation={automaticLocation}
    />
  );
}
