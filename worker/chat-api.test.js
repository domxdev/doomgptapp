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

test("routes Code Agent requests to its API using messages", async () => {
  const requestedUrls = [];
  globalThis.fetch = async (url, options) => {
    requestedUrls.push(url);
    const body = JSON.parse(options.body);
    assert.equal(body.messages[0].role, "system");
    assert.match(body.messages[0].content, /You are Code Agent/);
    assert.deepEqual(body.messages.slice(1), messages);
    return Response.json({ response: "API-selected response." });
  };

  const answer = await callDoomGPT(messages, new AbortController().signal);

  assert.equal(answer, "API-selected response.");
  assert.deepEqual(requestedUrls, ["https://doomapi.2gpt.workers.dev"]);
});

test("routes Help Agent requests to its API using a prompt", async () => {
  const requestedUrls = [];
  globalThis.fetch = async (url, options) => {
    requestedUrls.push(url);
    const body = JSON.parse(options.body);
    assert.deepEqual(Object.keys(body), ["prompt"]);
    assert.match(body.prompt, /^Instructions:\nYou are Help Agent/);
    assert.match(body.prompt, /User:\nHello$/);
    return Response.json({ response: "Explanation." });
  };

  const answer = await callDoomGPT(messages, new AbortController().signal, "help");

  assert.equal(answer, "Explanation.");
  assert.deepEqual(requestedUrls, ["https://doomgpt-api.domx28718.workers.dev"]);
});

test("rejects unsupported chat agents", async () => {
  await assert.rejects(
    callDoomGPT(messages, new AbortController().signal, "unknown"),
    /Unsupported chat agent/,
  );
});

test("surfaces API errors without trying another endpoint", async () => {
  const requestedUrls = [];
  globalThis.fetch = async (url) => {
    requestedUrls.push(url);
    return Response.json({ error: "5007: No such model configured." }, { status: 500 });
  };

  await assert.rejects(callDoomGPT(messages, new AbortController().signal), /5007: No such model/);
  assert.deepEqual(requestedUrls, ["https://doomapi.2gpt.workers.dev"]);
});

test("waits for the API response without an application timeout", async () => {
  const requestedUrls = [];
  const originalSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (callback, delay, ...args) => (
    originalSetTimeout(callback, delay === 25_000 ? 0 : delay, ...args)
  );
  let resolveResponse;
  globalThis.fetch = async (url, options) => {
    requestedUrls.push(url);
    const body = JSON.parse(options.body);
    assert.equal(body.messages[0].role, "system");
    assert.match(body.messages[0].content, /You are Code Agent/);
    assert.deepEqual(body.messages.slice(1), messages);
    return new Promise((resolve) => {
      resolveResponse = resolve;
    });
  };

  try {
    let settled = false;
    const result = callDoomGPT(messages, new AbortController().signal).then(
      (answer) => {
        settled = true;
        return answer;
      },
      (error) => {
        settled = true;
        return error;
      },
    );
    await new Promise((resolve) => originalSetTimeout(resolve, 10));
    assert.equal(settled, false);

    resolveResponse(Response.json({ response: "The API has replied." }));
    assert.equal(await result, "The API has replied.");
    assert.deepEqual(requestedUrls, ["https://doomapi.2gpt.workers.dev"]);
  } finally {
    globalThis.setTimeout = originalSetTimeout;
  }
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
  assert.equal(callCount, 0);
});

test("returns and persists a completed reply", async () => {
  globalThis.fetch = async () => Response.json({ response: "Saved reply." });
  const DB = makeDatabaseMock();

  const reply = await generateChatReply({ DB }, {
    chatId: "chat-1",
    userId: "user-1",
    assistantMessageId: "reply-1",
    messages,
    usedTrialReply: false,
  });

  assert.equal(DB.statements.length, 2);
  assert.deepEqual(reply, { content: "Saved reply.", status: "complete" });
  assert.match(DB.statements[0].query, /status = 'complete'/);
  assert.deepEqual(DB.statements[0].values, ["Saved reply.", "reply-1", "chat-1"]);
  assert.match(DB.statements[1].query, /UPDATE chats/);
});

test("marks a failed reply and refunds its trial reply", async () => {
  globalThis.fetch = async () => new Response("Unavailable.", { status: 503 });
  const DB = makeDatabaseMock();

  await generateChatReply({ DB }, {
    chatId: "chat-1",
    userId: "user-1",
    assistantMessageId: "reply-1",
    messages,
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

test("explains provider quota errors in the failed reply", async () => {
  globalThis.fetch = async () => Response.json(
    { error: "4006: you have used up your daily free allocation." },
    { status: 500 },
  );
  const DB = makeDatabaseMock();

  await generateChatReply({ DB }, {
    chatId: "chat-1",
    userId: "user-1",
    assistantMessageId: "reply-1",
    messages,
    usedTrialReply: false,
  });

  assert.equal(
    DB.statements[0].values[0],
    "The AI service has reached its current usage limit. Please try again later.",
  );
});

test("explains when the API model is misconfigured", async () => {
  globalThis.fetch = async () => Response.json(
    { error: "5007: No such model configured." },
    { status: 500 },
  );
  const DB = makeDatabaseMock();

  await generateChatReply({ DB }, {
    chatId: "chat-1",
    userId: "user-1",
    assistantMessageId: "reply-1",
    messages,
    usedTrialReply: false,
  });

  assert.equal(
    DB.statements[0].values[0],
    "The AI service is temporarily misconfigured. Please try again later.",
  );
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
