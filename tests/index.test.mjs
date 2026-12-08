import assert from "node:assert/strict";
import test from "node:test";
import { handleApi } from "../worker/index.ts";

const localEnv = { DEV_BYPASS_ACCESS: "1" };
function textRequest() {
  return new Request("http://localhost:8787/api/text", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: "早安" }),
  });
}

test("API requests without a login are rejected", async () => {
  const response = await handleApi(textRequest(), {});
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: "unauthorized" });
});

test("GET /api/session accepts the local development bypass", async () => {
  const response = await handleApi(new Request("http://localhost:8787/api/session"), localEnv);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: "ok" });
});

test("POST /api/text reports a missing Anthropic key", async () => {
  const response = await handleApi(textRequest(), localEnv);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "missing_anthropic_key" });
});

test("POST /api/text streams the injected translation as plain text", async () => {
  async function* streamer(params) {
    assert.equal(params.messages[0].content, "早安");
    for (const text of ["おはよう", "ございます"]) {
      yield { type: "content_block_delta", delta: { type: "text_delta", text } };
    }
  }
  const response = await handleApi(textRequest(), { ...localEnv, ANTHROPIC_API_KEY: "test-only" }, { streamer });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "text/plain; charset=utf-8");
  assert.equal(await response.text(), "おはようございます");
});
