import { findRoute, RouteProblem } from "./plan";

self.onmessage = ({ data }: MessageEvent<RouteProblem>) => {
  self.postMessage(findRoute(data));
};
