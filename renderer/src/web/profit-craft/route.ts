import { toRaw } from "vue";
import type { CraftRoute, RouteProblem } from "./plan";

/** Takes a few seconds, so it's done away from the overlay */
export function findRouteInBackground(
  problem: RouteProblem,
  signal: AbortSignal,
): Promise<CraftRoute | null> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const worker = new Worker(new URL("./route.worker.ts", import.meta.url), {
      type: "module",
    });
    const stop = () => {
      worker.terminate();
      reject(signal.reason);
    };
    const finish = () => {
      worker.terminate();
      signal.removeEventListener("abort", stop);
    };
    signal.addEventListener("abort", stop, { once: true });
    worker.onmessage = ({ data }: MessageEvent<CraftRoute | null>) => {
      finish();
      resolve(data);
    };
    worker.onerror = (e) => {
      finish();
      reject(new Error(e.message || "Could not plan the craft"));
    };
    worker.postMessage(toRaw(problem));
  });
}
