import assert from "node:assert/strict";
import test from "node:test";
import { createRealtimeSecret, extractSecret, RT_KEYWORDS } from "../worker/realtime.ts";

const env = { OPENAI_API_KEY: "test-only" };

test("extractSecret reads each supported response shape", () => {
  for (const body of [{ value: "x" }, { client_secret: "x" }, { client_secret: { value: "x" } }]) {
    assert.equal(extractSecret(body), "x");
  }
  for (const body of [null, "x", {}, { value: "" }, { value: 3 }, { client_secret: {} }, { client_secret: { value: 3 } }]) {
    assert.equal(extractSecret(body), null);
  }
});

test("a missing OpenAI key is rejected before fetch", async () => {
  const unexpectedFetch = () => assert.fail("unexpected upstream request");
  assert.deepEqual(await createRealtimeSecret({}, unexpectedFetch), { status: 503, body: { error: "missing_openai_key" } });
});

test("upstream errors include the message", async () => {
  const fakeFetch = async () => Response.json({ error: { message: "bad model" } }, { status: 400 });
  assert.deepEqual(await createRealtimeSecret(env, fakeFetch), {
    status: 502, body: { error: "openai_error", upstreamStatus: 400, message: "bad model" },
  });
});

test("the session is transcription-only with manual turns, and returns the short-lived secret", async () => {
  const fakeFetch = async (url, init) => {
    assert.equal(url, "https://api.openai.com/v1/realtime/client_secrets");
    assert.equal(init.method, "POST");
    const { session } = JSON.parse(init.body);
    assert.equal(session.type, "transcription");
    assert.equal(session.audio.input.transcription.model, "gpt-live-transcribe");
    assert.deepEqual(session.audio.input.transcription.keywords, [...RT_KEYWORDS]);
    assert.equal(session.audio.input.turn_detection, null);
    assert.equal(session.audio.output, undefined);
    return Response.json({ value: "fixture" });
  };
  const result = await createRealtimeSecret(env, fakeFetch);
  assert.equal(result.status, 200);
  assert.equal(result.body.secret, "fixture");
  assert.equal(result.body.model, "gpt-live-transcribe");
  assert.equal(result.body.callsUrl, "https://api.openai.com/v1/realtime/calls");
  assert.equal(result.body.input.turn_detection, null);
});

test("a successful upstream response with an empty nested secret is rejected", async () => {
  const fakeFetch = async () => Response.json({ client_secret: { value: "" } });
  const result = await createRealtimeSecret(env, fakeFetch);
  assert.equal(result.status, 502);
  assert.equal(result.body.error, "no_secret_in_response");
});
