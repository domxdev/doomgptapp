import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { callDoomGPT } from "./index.js";

const originalFetch = globalThis.fetch;
const messages = [{ role: "user", content: "Hello" }];

afterEach(() => {
  globalThis.fetch = originalFetch;
});

test("fails over when the primary API returns a timeout", async () => {
  let callCount = 0;
  globalThis.fetch = async () => {
    callCount += 1;
    return callCount === 1
      ? new Response("Request timed out.", { status: 408 })
      : Response.json({ response: "Recovered response." });
  };

  const answer = await callDoomGPT(messages, new AbortController().signal);

  assert.equal(answer, "Recovered response.");
  assert.equal(callCount, 2);
});

test("fails over when an endpoint rejects its credentials", async () => {
  let callCount = 0;
  globalThis.fetch = async () => {
    callCount += 1;
    return callCount === 1
      ? new Response("Unauthorized.", { status: 401 })
      : Response.json({ reply: "Backup response." });
  };

  const answer = await callDoomGPT(messages, new AbortController().signal);

  assert.equal(answer, "Backup response.");
  assert.equal(callCount, 2);
});

test("uses Cloudflare Workers AI when both configured APIs fail", async () => {
  let fetchCount = 0;
  let aiCall;
  globalThis.fetch = async () => {
    fetchCount += 1;
    return new Response("Unavailable.", { status: 503 });
  };
  const ai = {
    async run(model, input) {
      aiCall = { model, input };
      return { response: "Cloudflare fallback response." };
    },
  };

  const answer = await callDoomGPT(messages, new AbortController().signal, ai);

  assert.equal(answer, "Cloudflare fallback response.");
  assert.equal(fetchCount, 2);
  assert.equal(aiCall.model, "@cf/meta/llama-3.3-70b-instruct-fp8-fast");
  assert.deepEqual(aiCall.input.messages.map(({ role }) => role), ["system", "user"]);
});

test("does not fail over after the caller cancels", async () => {
  const controller = new AbortController();
  controller.abort();
  let callCount = 0;
  globalThis.fetch = async () => {
    callCount += 1;
    throw new DOMException("Request aborted.", "AbortError");
  };

  await assert.rejects(callDoomGPT(messages, controller.signal), { name: "AbortError" });
  assert.equal(callCount, 1);
});
