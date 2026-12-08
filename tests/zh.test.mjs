import assert from "node:assert/strict";
import test from "node:test";
import { toTaiwan } from "../public/src/zh.js";

test("simplified quick subtitles become Taiwan Traditional", () => {
  assert.equal(toTaiwan("不好意思，缆车开到几点？"), "不好意思，纜車開到幾點？");
  assert.equal(toTaiwan("这个软件"), "這個軟體");
  assert.equal(toTaiwan("滑雪场的雪很好"), "滑雪場的雪很好");
});

test("Traditional text and empty input are left unchanged", () => {
  assert.equal(toTaiwan("請問吊椅纜車營業到幾點？"), "請問吊椅纜車營業到幾點？");
  assert.equal(toTaiwan(""), "");
});
