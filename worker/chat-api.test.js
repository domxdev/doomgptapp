import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import worker, { callDoomGPT, generateChatReply, getBillingStatus } from "./index.js";

const originalFetch = globalThis.fetch;
const messages = [{ role: "user", content: "Hello" }];

function makeDatabaseMock(pushTokens = []) {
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
        async all() {
          return { results: this.query.includes("SELECT token FROM device_push_tokens") ? pushTokens : [] };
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
    assert.equal(typeof body.messages[0].content, "string");
    assert.deepEqual(body.messages.slice(1), messages);
    return Response.json({ response: "API-selected response." });
  };

  const answer = await callDoomGPT(messages, new AbortController().signal, "code");

  assert.equal(answer, "API-selected response.");
  assert.deepEqual(requestedUrls, ["https://doomgpt-api.domx28718.workers.dev"]);
});

test("routes Help Agent requests to its API using a prompt", async () => {
  const requestedUrls = [];
  globalThis.fetch = async (url, options) => {
    requestedUrls.push(url);
    const body = JSON.parse(options.body);
    assert.deepEqual(Object.keys(body), ["prompt"]);
    assert.match(body.prompt, /^Instructions:\n/);
    assert.match(body.prompt, /User:\nHello$/);
    return Response.json({ response: "Explanation." });
  };

  const answer = await callDoomGPT(messages, new AbortController().signal, "help");

  assert.equal(answer, "Explanation.");
  assert.deepEqual(requestedUrls, ["https://doomapi.2gpt.workers.dev"]);
});

test("uses Help Agent when no agent is specified", async () => {
  const requestedUrls = [];
  globalThis.fetch = async (url, options) => {
    requestedUrls.push(url);
    const body = JSON.parse(options.body);
    assert.deepEqual(Object.keys(body), ["prompt"]);
    assert.match(body.prompt, /^Instructions:\n/);
    return Response.json({ response: "Explanation." });
  };

  const answer = await callDoomGPT(messages, new AbortController().signal);

  assert.equal(answer, "Explanation.");
  assert.deepEqual(requestedUrls, ["https://doomapi.2gpt.workers.dev"]);
});

test("rejects unsupported chat agents", async () => {
  await assert.rejects(
    callDoomGPT(messages, new AbortController().signal, "unknown"),
    /Unsupported chat agent/,
  );
});

test("blocks Code Agent requests from free users", async () => {
  const DB = {
    prepare(query) {
      return {
        bind() {
          return this;
        },
        async first() {
          if (query.includes("SELECT users.id, users.email")) {
            return { id: "user-1", email: "free@example.com" };
          }
          if (query.includes("plan_expires_at AS paidUntil")) {
            return { paidUntil: null };
          }
          throw new Error(`Unexpected query: ${query}`);
        },
      };
    },
  };
  const response = await worker.fetch(new Request("https://doomgpt.test/api/chat", {
    method: "POST",
    headers: {
      Cookie: "doomgpt_session=test-session",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ message: "Write code", agent: "code" }),
  }), { DB });

  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), {
    error: "Code Agent is available to Pro users only.",
    billing: {
      trialLimit: 15,
      trialUsed: 0,
      trialRemaining: 15,
      trialResetsAt: null,
      isPaid: false,
      paidUntil: null,
      priceNaira: 12000,
    },
  });
});

test("surfaces API errors without trying another endpoint", async () => {
  const requestedUrls = [];
  globalThis.fetch = async (url) => {
    requestedUrls.push(url);
    return Response.json({ error: "5007: No such model configured." }, { status: 500 });
  };

  await assert.rejects(callDoomGPT(messages, new AbortController().signal, "code"), /5007: No such model/);
  assert.deepEqual(requestedUrls, ["https://doomgpt-api.domx28718.workers.dev"]);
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
    assert.equal(typeof body.messages[0].content, "string");
    assert.deepEqual(body.messages.slice(1), messages);
    return new Promise((resolve) => {
      resolveResponse = resolve;
    });
  };

  try {
    let settled = false;
    const result = callDoomGPT(messages, new AbortController().signal, "code").then(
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
    assert.deepEqual(requestedUrls, ["https://doomgpt-api.domx28718.workers.dev"]);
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

  await assert.rejects(callDoomGPT(messages, controller.signal, "code"), { name: "AbortError" });
  assert.equal(callCount, 0);
});

test("registers an authenticated device token for push notifications", async () => {
  const statements = [];
  const DB = {
    prepare(query) {
      return {
        values: [],
        bind(...values) {
          this.values = values;
          return this;
        },
        async first() {
          return { id: "user-1", email: "user@example.com" };
        },
        async run() {
          statements.push({ query, values: this.values });
        },
      };
    },
  };
  const response = await worker.fetch(new Request("https://doomgpt.test/api/notifications/device", {
    method: "POST",
    headers: {
      Cookie: "doomgpt_session=test-session",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ token: "firebase-device-token" }),
  }), { DB });

  assert.equal(response.status, 200);
  assert.deepEqual(statements, [{
    query: "INSERT INTO device_push_tokens (user_id, token) VALUES (?, ?) ON CONFLICT(token) DO UPDATE SET user_id = excluded.user_id, updated_at = datetime('now')",
    values: ["user-1", "firebase-device-token"],
  }]);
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

test("sends a high-priority FCM alert after a reply completes", async () => {
  const keyPair = await crypto.subtle.generateKey({
    name: "RSASSA-PKCS1-v1_5",
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]),
    hash: "SHA-256",
  }, true, ["sign", "verify"]);
  const privateKey = Buffer.from(await crypto.subtle.exportKey("pkcs8", keyPair.privateKey)).toString("base64");
  let pushMessage;
  globalThis.fetch = async (url, options) => {
    if (url === "https://doomapi.2gpt.workers.dev") {
      return Response.json({ response: "Your reply is ready." });
    }
    if (url === "https://oauth2.googleapis.com/token") {
      return Response.json({ access_token: "test-access-token" });
    }
    if (String(url).startsWith("https://fcm.googleapis.com/v1/projects/test-project/")) {
      assert.equal(options.headers.Authorization, "Bearer test-access-token");
      pushMessage = JSON.parse(options.body).message;
      return Response.json({ name: "projects/test-project/messages/1" });
    }
    throw new Error(`Unexpected request: ${url}`);
  };
  const DB = makeDatabaseMock([{ token: "firebase-device-token" }]);

  await generateChatReply({
    DB,
    FCM_PROJECT_ID: "test-project",
    FCM_CLIENT_EMAIL: "firebase@example.iam.gserviceaccount.com",
    FCM_PRIVATE_KEY: `-----BEGIN PRIVATE KEY-----\n${privateKey}\n-----END PRIVATE KEY-----`,
  }, {
    chatId: "chat-1",
    userId: "user-1",
    assistantMessageId: "reply-1",
    messages,
    usedTrialReply: false,
  });

  assert.deepEqual(pushMessage, {
    token: "firebase-device-token",
    notification: { title: "DoomGPT", body: "Your reply is ready." },
    data: { chatId: "chat-1" },
    android: {
      priority: "HIGH",
      notification: { channel_id: "doomgpt_replies", sound: "default" },
    },
  });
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
