import assert from "node:assert/strict";
import { test } from "node:test";
import adminWorker from "./admin-worker.js";

const adminPassword = "test-admin-password-with-at-least-32-bytes";

async function adminCookie() {
  const expiresAt = Math.floor(Date.now() / 1000) + 60;
  const payload = `${expiresAt}.${crypto.randomUUID()}`;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(adminPassword),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  const encode = (value) => Buffer.from(value).toString("base64url");
  return `doomgpt_admin=${encode(payload)}.${encode(signature)}`;
}

function makeDatabase() {
  const queries = [];
  const batches = [];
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
          return { id: "user-1" };
        },
        async run() {
          queries.push({ query: this.query, values: this.values });
        },
      };
    },
    async batch(statements) {
      batches.push(statements.map(({ query, values }) => ({ query, values })));
    },
  };
  return { DB, queries, batches };
}

test("suspending a user revokes their sessions atomically", async () => {
  const { DB, queries, batches } = makeDatabase();
  const response = await adminWorker.fetch(new Request("https://admin.doomgpt.test/api/suspension", {
    method: "POST",
    headers: {
      Cookie: await adminCookie(),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ email: "user@example.com", suspended: true }),
  }), { DB, ADMIN_PASSWORD: adminPassword });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    ok: true,
    email: "user@example.com",
    suspended: true,
  });
  assert.equal(queries.length, 1);
  assert.equal(batches.length, 1);
  assert.match(batches[0][0].query, /SET is_suspended = 1/);
  assert.match(batches[0][1].query, /DELETE FROM sessions WHERE user_id = \?/);
});

test("restoring a suspended user re-enables sign-in", async () => {
  const { DB, queries } = makeDatabase();
  const response = await adminWorker.fetch(new Request("https://admin.doomgpt.test/api/suspension", {
    method: "POST",
    headers: {
      Cookie: await adminCookie(),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ email: "user@example.com", suspended: false }),
  }), { DB, ADMIN_PASSWORD: adminPassword });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    ok: true,
    email: "user@example.com",
    suspended: false,
  });
  assert.match(queries[1].query, /SET is_suspended = 0/);
});
