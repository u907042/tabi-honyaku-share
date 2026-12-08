import assert from "node:assert/strict";
import test from "node:test";
import { buildRefine, buildText, textStream } from "../worker/claude.ts";

test("refine requires a valid direction and some nonblank input", () => {
  assert.equal(buildRefine({ direction: "en2ja", source: "雪" }), "bad_direction");
  assert.equal(buildRefine({ direction: "ja2zh", source: " ", quick: "\t" }), "empty");
});

test("refine accepts a whole segment up to 6000 characters, and an optional reference up to 2000", () => {
  const source = "雪".repeat(6000);
  const quick = "山".repeat(2000);
  const params = buildRefine({ direction: "zh2ja", source: source + "甲", quick: quick + "乙" });
  const prompt = params.messages[0].content;
  assert.ok(prompt.includes(source) && prompt.includes(quick));
  assert.doesNotMatch(prompt, /[甲乙]/);
  assert.doesNotMatch(buildRefine({ direction: "ja2zh", source: "おはよう" }).messages[0].content, /參考譯文/);
});

test("text accepts up to 2000 characters after trimming", () => {
  assert.equal(buildText({ text: " \n " }), "empty");
  const limit = "字".repeat(2000);
  assert.equal(buildText({ text: limit + "字" }), "too_long");
  assert.equal(buildText({ text: ` ${limit} ` }).messages[0].content, limit);
});

test("refine and text requests select the model, fallback and reasoning settings", () => {
  const refine = buildRefine({ direction: "ja2zh", source: "おはよう" });
  const text = buildText({ text: "早安" });
  assert.equal(refine.model, "claude-sonnet-5-5");
  assert.equal(text.model, "claude-opus-5-5");
  assert.deepEqual(refine.thinking, { type: "between_tools" });
  assert.equal(text.thinking, undefined);
  for (const params of [refine, text]) {
    assert.equal(params.stream, true);
    assert.equal(params.fallbacks, "default");
    assert.deepEqual(params.betas, ["server-side-fallback-2026-07-01"]);
    assert.equal(params.output_config.effort, "low");
  }
});

async function* events(stopReason) {
  yield { type: "content_block_delta", delta: { type: "text_delta", text: "纜車" } };
  yield { type: "content_block_delta", delta: { type: "thinking_delta", thinking: "略過" } };
  yield { type: "content_block_delta", delta: { type: "text_delta", text: "停駛" } };
  yield { type: "message_delta", delta: { stop_reason: stopReason } };
}

for (const [reason, suffix] of [
  ["end_turn", ""],
  ["refusal", "\n（模型拒絕翻譯這段內容）"],
  ["max_tokens", "\n（內容太長，已截斷）"],
]) {
  test(`textStream joins text deltas and handles ${reason}`, async () => {
    assert.equal(await new Response(textStream(events(reason))).text(), "纜車停駛" + suffix);
  });
}

test("textStream preserves partial text and reports an interrupted iterator", async () => {
  async function* interrupted() {
    yield { type: "content_block_delta", delta: { type: "text_delta", text: "纜車" } };
    throw new Error("fixture");
  }
  assert.equal(await new Response(textStream(interrupted())).text(), "纜車\n（翻譯中斷：網路錯誤）");
});
