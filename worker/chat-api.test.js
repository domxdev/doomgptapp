import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { callDoomGPT, generateChatReply, getBillingStatus } from "./index.js";

const originalFetch = globalThis.fetch;
const messages = [{ role: "user", content: "Hello" }];

function makeDatabaseMock() {
  const statements = [];
  return {
    statements,
    prepare(query) {
      return {
        query,
        values: [],
        bind(...values) {
          this.values = values;
          return this;
        },
        async run() {
          statements.push({ query: this.query, values: this.values });
        },
      };
    },
    async batch(batchStatements) {
      statements.push(...batchStatements.map(({ query, values }) => ({ query, values })));
    },
  };
}

afterEach(() => {
  globalThis.fetch = originalFetch;
});

test("tries the other API when the selected API fails", async () => {
  let callCount = 0;
  const requestedUrls = [];
  globalThis.fetch = async (url) => {
    callCount += 1;
    requestedUrls.push(url);
    return callCount === 1
      ? new Response("Unavailable.", { status: 503 })
      : Response.json({ response: "Recovered response." });
  };

  const answer = await callDoomGPT(messages, new AbortController().signal, "doomgpt-5.0");

  assert.equal(answer, "Recovered response.");
  assert.equal(callCount, 2);
  assert.deepEqual(requestedUrls, [
    "https://ai.doomgpt1.workers.dev",
    "https://doomgpt-api.domx28718.workers.dev",
  ]);
});

test("fails after both configured APIs fail", async () => {
  const requestedUrls = [];
  globalThis.fetch = async (url) => {
    requestedUrls.push(url);
    return new Response("Unavailable.", { status: 503 });
  };

  await assert.rejects(callDoomGPT(messages, new AbortController().signal), /HTTP 503/);
  assert.deepEqual(requestedUrls, [
    "https://ai.doomgpt1.workers.dev",
    "https://doomgpt-api.domx28718.workers.dev",
  ]);
});

test("uses Cloudflare Workers AI when both APIs fail", async () => {
  const requestedUrls = [];
  let aiCall;
  globalThis.fetch = async (url) => {
    requestedUrls.push(url);
    return new Response("Unavailable.", { status: 503 });
  };
  const ai = {
    async run(model, input) {
      aiCall = { model, input };
      return { response: "Cloudflare fallback response." };
    },
  };

  const answer = await callDoomGPT(messages, new AbortController().signal, "doomgpt-5.0", ai);

  assert.equal(answer, "Cloudflare fallback response.");
  assert.deepEqual(requestedUrls, [
    "https://ai.doomgpt1.workers.dev",
    "https://doomgpt-api.domx28718.workers.dev",
  ]);
  assert.equal(aiCall.model, "@cf/ibm-granite/granite-4.0-h-micro");
  assert.deepEqual(aiCall.input.messages.map(({ role }) => role), ["system", "user"]);
  assert.equal(aiCall.input.max_tokens, 128);
});

test("reads OpenAI-compatible replies from Cloudflare Workers AI", async () => {
  globalThis.fetch = async () => new Response("Unavailable.", { status: 503 });
  const ai = {
    async run() {
      return { choices: [{ message: { content: "Granite fallback response." } }] };
    },
  };

  const answer = await callDoomGPT(messages, new AbortController().signal, "doomgpt-5.0", ai);

  assert.equal(answer, "Granite fallback response.");
});

test("routes each chat model only to its assigned API", async () => {
  const requestedUrls = [];
  globalThis.fetch = async (url) => {
    requestedUrls.push(url);
    return Response.json({ response: "Fast response." });
  };

  await callDoomGPT(messages, new AbortController().signal, "doomgpt-3.9");
  await callDoomGPT(messages, new AbortController().signal, "doomgpt-5.0");

  assert.deepEqual(requestedUrls, [
    "https://doomgpt-api.domx28718.workers.dev",
    "https://ai.doomgpt1.workers.dev",
  ]);
});

test("times out a stalled API and tries the other API", async () => {
  const requestedUrls = [];
  const originalSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (callback, delay, ...args) => (
    originalSetTimeout(callback, delay === 8000 ? 0 : delay, ...args)
  );
  globalThis.fetch = async (url) => {
    requestedUrls.push(url);
    if (requestedUrls.length === 1) return new Promise(() => {});
    return Response.json({ response: "Recovered response." });
  };

  try {
    const answer = await callDoomGPT(messages, new AbortController().signal, "doomgpt-5.0");
    assert.equal(answer, "Recovered response.");
  } finally {
    globalThis.setTimeout = originalSetTimeout;
  }

  assert.deepEqual(requestedUrls, [
    "https://ai.doomgpt1.workers.dev",
    "https://doomgpt-api.domx28718.workers.dev",
  ]);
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

test("persists a completed background reply", async () => {
  globalThis.fetch = async () => Response.json({ response: "Saved reply." });
  const DB = makeDatabaseMock();

  await generateChatReply({ DB }, {
    chatId: "chat-1",
    userId: "user-1",
    assistantMessageId: "reply-1",
    modelMessages: messages,
    usedTrialReply: false,
  });

  assert.equal(DB.statements.length, 2);
  assert.match(DB.statements[0].query, /status = 'complete'/);
  assert.deepEqual(DB.statements[0].values, ["Saved reply.", "reply-1", "chat-1"]);
  assert.match(DB.statements[1].query, /UPDATE chats/);
});

test("marks a failed background reply and refunds its trial reply", async () => {
  globalThis.fetch = async () => new Response("Unavailable.", { status: 503 });
  const DB = makeDatabaseMock();

  await generateChatReply({ DB }, {
    chatId: "chat-1",
    userId: "user-1",
    assistantMessageId: "reply-1",
    modelMessages: messages,
    usedTrialReply: true,
  });

  assert.match(DB.statements[0].query, /status = 'failed'/);
  assert.deepEqual(DB.statements[0].values, [
    "I couldn't complete this reply. Please send your message again.",
    "reply-1",
    "chat-1",
  ]);
  assert.match(DB.statements[1].query, /trial_replies_used = MAX/);
});

test("reports the 15-request limit and its rolling 24-hour renewal", async () => {
  const trialWindowStartedAt = Math.floor(Date.now() / 1000) - 60;
  const DB = {
    prepare() {
      return {
        bind() {
          return this;
        },
        async first() {
          return {
            trialUsed: 3,
            trialWindowStartedAt,
            paidUntil: 0,
          };
        },
      };
    },
  };

  const billing = await getBillingStatus({ DB }, "user-1");

  assert.equal(billing.trialLimit, 15);
  assert.equal(billing.trialRemaining, 12);
  assert.equal(billing.trialResetsAt, trialWindowStartedAt + 24 * 60 * 60);
});

test("renews the 15-request allowance after 24 hours", async () => {
  const DB = {
    prepare() {
      return {
        bind() {
          return this;
        },
        async first() {
          return {
            trialUsed: 15,
            trialWindowStartedAt: Math.floor(Date.now() / 1000) - 24 * 60 * 60 - 1,
            paidUntil: 0,
          };
        },
      };
    },
  };

  const billing = await getBillingStatus({ DB }, "user-1");

  assert.equal(billing.trialRemaining, 15);
  assert.equal(billing.trialResetsAt, null);
});
