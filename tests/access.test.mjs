import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { accessEmail, teamDomain } from "../worker/access.ts";

const TEAM = "https://example-team.cloudflareaccess.com";

function request(host, token) {
  return new Request(`http://${host}/api/session`, {
    headers: token ? { "Cf-Access-Jwt-Assertion": token } : {},
  });
}

test("Access requires an audience, a valid team domain and a token before verification", async () => {
  const verify = async () => ({ payload: { email: "test@example.org" } });
  assert.equal(await accessEmail(request("example.workers.dev", "fixture"), {}, verify), null);
  assert.equal(await accessEmail(request("example.workers.dev", "fixture"), { ACCESS_AUD: "aud" }, verify), null);
  assert.equal(await accessEmail(request("example.workers.dev", "fixture"), { ACCESS_TEAM_DOMAIN: TEAM }, verify), null);
  assert.equal(await accessEmail(request("example.workers.dev"), { ACCESS_AUD: "aud", ACCESS_TEAM_DOMAIN: TEAM }, verify), null);
  assert.equal(await accessEmail(request("example.workers.dev", "fixture"), { ACCESS_AUD: "aud", ACCESS_TEAM_DOMAIN: "https://evil.example.com" }, verify), null);
});

test("teamDomain accepts only https cloudflareaccess.com team URLs", () => {
  assert.equal(teamDomain(`${TEAM}/`), TEAM);
  for (const bad of [undefined, "", "http://x.cloudflareaccess.com", "https://x.cloudflareaccess.com.evil.io", "https://evil.example.com"]) {
    assert.equal(teamDomain(bad), null);
  }
});

test("Access passes token and audiences to the verifier and returns the email", async () => {
  const verify = async (token, audiences, team) => {
    assert.equal(token, "fixture");
    assert.deepEqual(audiences, ["aud-1", "aud-2"]);
    assert.equal(team, TEAM);
    return { payload: { email: "Test@example.org" } };
  };
  assert.equal(await accessEmail(request("example.workers.dev", "fixture"), {
    ACCESS_AUD: "aud-1, aud-2", ACCESS_TEAM_DOMAIN: TEAM,
  }, verify), "test@example.org");
});

test("the development bypass is restricted to loopback hosts", async () => {
  const env = { DEV_BYPASS_ACCESS: "1" };
  for (const host of ["localhost:8787", "127.0.0.1:8787"]) {
    assert.equal(await accessEmail(request(host), env), "dev@localhost");
    assert.equal(await accessEmail(request(host), {}), null);
  }
  assert.equal(await accessEmail(request("example.workers.dev"), env), null);
});

test("the deployment configuration contains no development bypass", async () => {
  const config = await readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8");
  assert.doesNotMatch(config, /DEV_BYPASS_ACCESS/);
});
