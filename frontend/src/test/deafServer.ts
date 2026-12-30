import axios, {
  AxiosError,
  type AxiosAdapter,
  type InternalAxiosRequestConfig,
} from "axios";
import { onTestFinished } from "vitest";
import { api } from "@/lib/api/client";

/**
 * A server that does not answer the first request `deaf` picks. The request
 * mock keeps no time limit, so the adapter stands in for the browser's:
 * `runOutOfTime` ends the request only if it carries one. Every other request
 * goes on to the mock server.
 */
export function deafToTheFirst(
  deaf: (config: InternalAxiosRequestConfig) => boolean,
) {
  const original = api.defaults.adapter;
  const answering: AxiosAdapter = axios.getAdapter(original);
  /** The picked requests, in the order they were sent. */
  const sent: InternalAxiosRequestConfig[] = [];
  let runOutOfTime = () => {};
  api.defaults.adapter = (config) => {
    if (!deaf(config)) return answering(config);
    sent.push(config);
    if (sent.length > 1) return answering(config);
    return new Promise((_, reject) => {
      runOutOfTime = () => {
        if (!config.timeout) return;
        reject(new AxiosError("timeout", "ECONNABORTED", config, {}));
      };
    });
  };
  onTestFinished(() => {
    api.defaults.adapter = original;
  });
  return { sent, runOutOfTime: () => runOutOfTime() };
}
