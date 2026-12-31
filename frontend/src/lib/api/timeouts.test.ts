/**
 * No request waits for ever. On a connection that has gone quiet without
 * dropping, the time limit is what turns silence into an error a screen can
 * show; a file or an AI answer is given longer.
 */
import axios, { AxiosError, type InternalAxiosRequestConfig } from "axios";
import { afterEach, describe, expect, it } from "vitest";
import { http, HttpResponse } from "msw";
import { server } from "@/test/mocks/server";
import { deafToTheFirst } from "@/test/deafServer";
import { until } from "@/test/time";
import { extractApiError } from "@/lib/errors";
import { recipesCoreApi } from "@/modules/recipes/api/recipes_core";
import { recipesLinkingApi } from "@/modules/recipes/api/recipes_linking";
import { salesApi } from "@/modules/sales/api/sales";
import { aiConnectionsApi } from "./aiConnections";
import { authApi } from "./auth";
import { api } from "./client";
import { forgetLostAnswers, writeOnce } from "./idempotency";
import { organizationsApi } from "./organizations";
import { publicApi } from "./publicClient";
import { LONG_REQUEST_TIMEOUT_MS, REQUEST_TIMEOUT_MS } from "./timeouts";

const originals = {
  api: api.defaults.adapter,
  public: publicApi.defaults.adapter,
  bare: axios.defaults.adapter,
};

afterEach(() => {
  api.defaults.adapter = originals.api;
  publicApi.defaults.adapter = originals.public;
  axios.defaults.adapter = originals.bare;
  forgetLostAnswers();
});

/** Answers every request of the three clients and keeps what each asked for. */
function capture() {
  const sent: InternalAxiosRequestConfig[] = [];
  const answer = async (config: InternalAxiosRequestConfig) => {
    sent.push(config);
    return {
      data: {},
      status: 200,
      statusText: "OK",
      headers: {},
      config,
    };
  };
  api.defaults.adapter = answer;
  publicApi.defaults.adapter = answer;
  axios.defaults.adapter = answer;
  return sent;
}

const limits = (sent: InternalAxiosRequestConfig[]) =>
  sent.map((config) => config.timeout);

describe("the time limit of a request", () => {
  it("is set on every client, the ones without a session included", async () => {
    const sent = capture();

    await api.get("/anything");
    await api.post("/anything", { a: 1 });
    await publicApi.get("/public/anything");
    await authApi.getVersion();
    await organizationsApi.checkInvitation("CODE");

    expect(limits(sent)).toEqual(Array(5).fill(REQUEST_TIMEOUT_MS));
  });

  it("is longer for a file, going up or coming down", async () => {
    const sent = capture();
    const file = new FormData();

    await api.post("/upload", file);
    await api.get("/export", { responseType: "blob" });
    await api.post("/pdf", {}, { responseType: "arraybuffer" });
    await publicApi.post("/public/upload", file);

    expect(limits(sent)).toEqual(Array(4).fill(LONG_REQUEST_TIMEOUT_MS));
  });

  it("is longer where an AI model or a whole new organization is awaited", async () => {
    const sent = capture();

    await aiConnectionsApi.test({
      provider: "openai",
      api_key: "k",
      api_base_url: "",
      model_name: "m",
      capabilities: [],
    });
    await recipesCoreApi.previewImport({
      format: "url",
      url: "https://example.com",
    });
    await recipesLinkingApi.suggestIngredientMatches();
    await salesApi.draftFromText("two loaves");
    await authApi.openDemoSandbox(false, "en");

    expect(limits(sent)).toEqual(Array(5).fill(LONG_REQUEST_TIMEOUT_MS));
  });

  it("holds for the session refresh that every refused request waits for", async () => {
    const sent: InternalAxiosRequestConfig[] = [];
    api.defaults.adapter = async (config) => {
      throw new AxiosError(
        "Unauthorized",
        "ERR_BAD_REQUEST",
        config,
        {},
        {
          status: 401,
          statusText: "Unauthorized",
          data: {},
          headers: {},
          config,
        },
      );
    };
    axios.defaults.adapter = async (config) => {
      sent.push(config);
      throw new AxiosError("Network Error", "ERR_NETWORK", config, {});
    };

    await expect(api.get("/anything")).rejects.toThrow();

    expect(limits(sent)).toEqual([REQUEST_TIMEOUT_MS]);
  });

  it("ends an unanswered write as a lost connection, and sends it again under the same key", async () => {
    const keys: (string | null)[] = [];
    server.use(
      http.post("*/api/v1/categories", ({ request }) => {
        keys.push(request.headers.get("Idempotency-Key"));
        return HttpResponse.json({ id: "i1" });
      }),
    );
    const { sent, runOutOfTime } = deafToTheFirst(
      (config) => config.url === "/categories",
    );

    let failure: unknown;
    void writeOnce
      .post("/categories", { code: "A" })
      .catch((error: unknown) => {
        failure = error;
      });
    await until(() => sent.length === 1);
    expect(sent[0].timeout).toBe(REQUEST_TIMEOUT_MS);
    runOutOfTime();
    await until(() => failure !== undefined);

    expect(extractApiError(failure, "fallback")).toBe(
      "Cannot reach the server",
    );

    await writeOnce.post("/categories", { code: "A" });
    expect(sent).toHaveLength(2);
    expect(keys).toEqual([sent[0].headers["Idempotency-Key"]]);
  });
});
