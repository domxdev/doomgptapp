import test from "node:test";
import assert from "node:assert/strict";
import { isAllowedLabRequest, isAllowedLabUrl } from "./index.js";

test("allows only loopback HTTP lab URLs", () => {
  assert.equal(isAllowedLabUrl("http://localhost:3000"), true);
  assert.equal(isAllowedLabUrl("http://127.0.0.1:8080/lab"), true);
  assert.equal(isAllowedLabUrl("http://[::1]:5000"), true);
});

test("rejects public hosts, alternate protocols, and credentialed URLs", () => {
  assert.equal(isAllowedLabUrl("https://example.com"), false);
  assert.equal(isAllowedLabUrl("http://localhost.example.com"), false);
  assert.equal(isAllowedLabUrl("https://localhost"), false);
  assert.equal(isAllowedLabUrl("file:///C:/Users/example"), false);
  assert.equal(isAllowedLabUrl("http://user:pass@localhost:3000"), false);
  assert.equal(isAllowedLabUrl("not a URL"), false);
});

test("keeps every browser request on the exact selected local origin", () => {
  const origin = "http://localhost:3000";
  assert.equal(isAllowedLabRequest("http://localhost:3000/assets/app.js", origin), true);
  assert.equal(isAllowedLabRequest("http://localhost:4317/api/page", origin), false);
  assert.equal(isAllowedLabRequest("http://127.0.0.1:3000/page", origin), false);
  assert.equal(isAllowedLabRequest("https://example.com", origin), false);
});
