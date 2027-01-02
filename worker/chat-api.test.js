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

async function passwordHash(password, salt) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const saltBytes = Uint8Array.from(salt.match(/.{2}/g), (part) => parseInt(part, 16));
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: saltBytes, iterations: 100000, hash: "SHA-256" },
    key,
    256,
  );
  return [...new Uint8Array(bits)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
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
      weeklyCreditsLimit: 5,
      weeklyCreditsUsed: 0,
      weeklyCreditsRemaining: 5,
      weeklyCreditsResetsAt: null,
      bonusCredits: 0,
      creditsRemaining: 5,
      referralCode: null,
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

test("requires email verification before awarding referral credits", async () => {
  const batches = [];
  const sentMessages = [];
  globalThis.fetch = async (url, options) => {
    sentMessages.push({ url, headers: options.headers, body: JSON.parse(options.body) });
    return Response.json({ id: "resend-message-1" });
  };
  const DB = {
    prepare(query) {
      return {
        query,
        values: [],
        bind(...values) {
          this.values = values;
          return this;
        },
        async first() {
          return query.includes("SELECT id FROM users WHERE referral_code = ?")
            ? { id: "referrer-1" }
            : null;
        },
        async run() {},
      };
    },
    async batch(statements) {
      batches.push(statements.map(({ query, values }) => ({ query, values })));
    },
  };
  const response = await worker.fetch(new Request("https://doomgpt.test/api/auth/signup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: "new-user@example.com",
      password: "secure-password",
      referralCode: "A1B2C3D4E5F60718",
    }),
  }), {
    DB,
    RESEND_API_KEY: "re_test-api-key",
    RESEND_FROM_EMAIL: "verify@example.com",
  });

  assert.equal(response.status, 202);
  assert.deepEqual(await response.json(), { verificationRequired: true });
  assert.equal(response.headers.get("Set-Cookie"), null);
  assert.equal(batches.length, 1);
  assert.equal(batches[0].length, 2);
  assert.match(batches[0][0].query, /referral_code, referred_by, email_verified/);
  assert.equal(batches[0][0].values[1], "new-user@example.com");
  assert.equal(batches[0][0].values[4].length, 16);
  assert.equal(batches[0][0].values[5], "referrer-1");
  assert.match(batches[0][1].query, /INSERT INTO email_verification_codes/);
  assert.equal(sentMessages.length, 1);
  assert.equal(sentMessages[0].url, "https://api.resend.com/emails");
  assert.equal(sentMessages[0].headers.Authorization, "Bearer re_test-api-key");
  assert.equal(sentMessages[0].body.from, "verify@example.com");
  assert.deepEqual(sentMessages[0].body.to, ["new-user@example.com"]);
  assert.equal(sentMessages[0].body.subject, "Your DoomGPT verification code");
  assert.match(sentMessages[0].body.text, /Your DoomGPT verification code is \d{6}\. It expires in 10 minutes\./);
  assert.doesNotMatch(JSON.stringify(batches), /bonus_credits/);
});

test("a valid email code verifies the account and grants its referral reward once", async () => {
  const code = "492581";
  const userId = "pending-user";
  const resendApiKey = "re_test-api-key";
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(resendApiKey),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${userId}:${code}`),
  );
  const codeHash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  const batches = [];
  const queries = [];
  const DB = {
    prepare(query) {
      return {
        query,
        values: [],
        bind(...values) {
          this.values = values;
          return this;
        },
        async first() {
          queries.push({ query: this.query, values: this.values });
          if (this.query.includes("LEFT JOIN email_verification_codes")) {
            return {
              id: userId,
              email: "new-user@example.com",
              email_verified: 0,
              is_suspended: 0,
              code_hash: codeHash,
              expires_at: Math.floor(Date.now() / 1000) + 300,
              attempts: 0,
            };
          }
          return null;
        },
        async run() {
          queries.push({ query: this.query, values: this.values });
        },
      };
    },
    async batch(statements) {
      batches.push(statements.map(({ query, values }) => ({ query, values })));
      return [{ meta: { changes: 1 } }, { meta: { changes: 1 } }, { meta: { changes: 1 } }];
    },
  };
  const response = await worker.fetch(new Request("https://doomgpt.test/api/auth/verify-email", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "new-user@example.com", code }),
  }), { DB, RESEND_API_KEY: resendApiKey });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    user: { id: userId, email: "new-user@example.com" },
  });
  assert.match(response.headers.get("Set-Cookie"), /doomgpt_session=/);
  assert.equal(batches.length, 1);
  assert.match(batches[0][0].query, /SET email_verified = 1/);
  assert.match(batches[0][1].query, /bonus_credits = bonus_credits \+/);
  assert.match(batches[0][1].query, /changes\(\) = 1/);
  assert.match(batches[0][2].query, /DELETE FROM email_verification_codes/);
  assert.match(queries.at(-1).query, /INSERT INTO sessions/);
});

test("unverified users cannot sign in before confirming their email", async () => {
  const password = "secure-password";
  const salt = "00112233445566778899aabbccddeeff";
  const DB = {
    prepare(query) {
      return {
        bind() { return this; },
        async first() {
          return {
            id: "pending-user",
            email: "pending@example.com",
            password_hash: await passwordHash(password, salt),
            password_salt: salt,
            is_suspended: 0,
            email_verified: 0,
          };
        },
      };
    },
  };
  const response = await worker.fetch(new Request("https://doomgpt.test/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "pending@example.com", password }),
  }), { DB });

  assert.equal(response.status, 403);
  assert.match((await response.json()).error, /verify your email/i);
  assert.equal(response.headers.get("Set-Cookie"), null);
});

test("suspended users cannot create new sessions", async () => {
  const password = "secure-password";
  const salt = "00112233445566778899aabbccddeeff";
  const queries = [];
  const DB = {
    prepare(query) {
      return {
        bind() { return this; },
        async first() {
          queries.push(query);
          return {
            id: "suspended-user",
            email: "suspended@example.com",
            password_hash: await passwordHash(password, salt),
            password_salt: salt,
            is_suspended: 1,
          };
        },
        async run() {
          queries.push(query);
        },
      };
    },
  };
  const response = await worker.fetch(new Request("https://doomgpt.test/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "suspended@example.com", password }),
  }), { DB });

  assert.equal(response.status, 403);
  assert.match((await response.json()).error, /suspended/i);
  assert.equal(queries.length, 1);
  assert.match(queries[0], /is_suspended/);
});

test("suspended users cannot use existing sessions", async () => {
  const queries = [];
  const DB = {
    prepare(query) {
      return {
        bind() { return this; },
        async first() {
          queries.push(query);
          return null;
        },
      };
    },
  };
  const response = await worker.fetch(new Request("https://doomgpt.test/api/auth/me", {
    headers: { Cookie: "doomgpt_session=old-session-token" },
  }), { DB });

  assert.equal(response.status, 401);
  assert.match(queries[0], /users\.is_suspended = 0/);
});

test("returns and persists a completed reply", async () => {
  globalThis.fetch = async () => Response.json({ response: "Saved reply." });
  const DB = makeDatabaseMock();

  const reply = await generateChatReply({ DB }, {
    chatId: "chat-1",
    userId: "user-1",
    assistantMessageId: "reply-1",
    messages,
    creditSource: "paid",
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
    creditSource: "paid",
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

test("marks a failed reply and refunds its weekly credit", async () => {
  globalThis.fetch = async () => new Response("Unavailable.", { status: 503 });
  const DB = makeDatabaseMock();

  await generateChatReply({ DB }, {
    chatId: "chat-1",
    userId: "user-1",
    assistantMessageId: "reply-1",
    messages,
    creditSource: "weekly",
    weeklyWindowStartedAt: 12345,
  });

  assert.match(DB.statements[0].query, /status = 'failed'/);
  assert.deepEqual(DB.statements[0].values, [
    "I couldn't complete this reply. Please send your message again.",
    "reply-1",
    "chat-1",
  ]);
  assert.match(DB.statements[1].query, /weekly_credits_used = MAX/);
  assert.deepEqual(DB.statements[1].values, ["user-1", 12345]);
});

test("returns a failed referral reply credit to the banked balance", async () => {
  globalThis.fetch = async () => new Response("Unavailable.", { status: 503 });
  const DB = makeDatabaseMock();

  await generateChatReply({ DB }, {
    chatId: "chat-1",
    userId: "user-1",
    assistantMessageId: "reply-1",
    messages,
    creditSource: "bonus",
  });

  assert.match(DB.statements[1].query, /bonus_credits = bonus_credits \+ 1/);
  assert.deepEqual(DB.statements[1].values, ["user-1"]);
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
    creditSource: "paid",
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
    creditSource: "paid",
  });

  assert.equal(
    DB.statements[0].values[0],
    "The AI service is temporarily misconfigured. Please try again later.",
  );
});

test("reports weekly and banked referral credits with the renewal time", async () => {
  const weeklyWindowStartedAt = Math.floor(Date.now() / 1000) - 60;
  const DB = {
    prepare() {
      return {
        bind() {
          return this;
        },
        async first() {
          return {
            weeklyCreditsUsed: 3,
            weeklyWindowStartedAt,
            bonusCredits: 2,
            referralCode: "a1b2c3d4e5f60718",
            paidUntil: 0,
          };
        },
      };
    },
  };

  const billing = await getBillingStatus({ DB }, "user-1");

  assert.equal(billing.weeklyCreditsLimit, 5);
  assert.equal(billing.weeklyCreditsUsed, 3);
  assert.equal(billing.weeklyCreditsRemaining, 2);
  assert.equal(billing.bonusCredits, 2);
  assert.equal(billing.creditsRemaining, 4);
  assert.equal(billing.referralCode, "a1b2c3d4e5f60718");
  assert.equal(billing.weeklyCreditsResetsAt, weeklyWindowStartedAt + 7 * 24 * 60 * 60);
});

test("renews the five weekly credits after seven days without expiring bonus credits", async () => {
  const DB = {
    prepare() {
      return {
        bind() {
          return this;
        },
        async first() {
          return {
            weeklyCreditsUsed: 5,
            weeklyWindowStartedAt: Math.floor(Date.now() / 1000) - 7 * 24 * 60 * 60 - 1,
            bonusCredits: 4,
            paidUntil: 0,
          };
        },
      };
    },
  };

  const billing = await getBillingStatus({ DB }, "user-1");

  assert.equal(billing.weeklyCreditsUsed, 0);
  assert.equal(billing.weeklyCreditsRemaining, 5);
  assert.equal(billing.bonusCredits, 4);
  assert.equal(billing.creditsRemaining, 9);
  assert.equal(billing.weeklyCreditsResetsAt, null);
});
