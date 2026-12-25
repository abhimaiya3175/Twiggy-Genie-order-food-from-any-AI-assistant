import { AsyncLocalStorage } from "node:async_hooks";
export const context = new AsyncLocalStorage<{ trace: string; ip: string }>();
export const trace = () => context.getStore()?.trace || crypto.randomUUID();
export function log(action: string, code: number, started: number) {
  if (process.env.APP_ENV !== "test")
    console.info(
      JSON.stringify({
        action,
        code,
        request_id: trace(),
        ms: Math.round(performance.now() - started),
      }),
    );
}
