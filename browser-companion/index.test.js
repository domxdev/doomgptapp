import test from "node:test";
import assert from "node:assert/strict";
import { isAllowedBrowserRequest, isAllowedBrowserUrl } from "./index.js";

test("allows public HTTPS website URLs", () => {
  assert.equal(isAllowedBrowserUrl("https://example.com"), true);
  assert.equal(isAllowedBrowserUrl("https://shop.example.org/products?q=books"), true);
});

test("rejects insecure, private, and credentialed destinations", () => {
  assert.equal(isAllowedBrowserUrl("http://example.com"), false);
  assert.equal(isAllowedBrowserUrl("file:///C:/Users/example"), false);
  assert.equal(isAllowedBrowserUrl("https://localhost"), false);
  assert.equal(isAllowedBrowserUrl("https://printer.local"), false);
  assert.equal(isAllowedBrowserUrl("https://192.168.1.1"), false);
  assert.equal(isAllowedBrowserUrl("https://10.2.3.4"), false);
  assert.equal(isAllowedBrowserUrl("https://169.254.10.1"), false);
  assert.equal(isAllowedBrowserUrl("https://user:pass@example.com"), false);
  assert.equal(isAllowedBrowserUrl("not a URL"), false);
});

test("browser requests use the same public HTTPS destination policy", () => {
  assert.equal(isAllowedBrowserRequest("https://example.com/assets/app.js"), true);
  assert.equal(isAllowedBrowserRequest("http://127.0.0.1:4317/api/page"), false);
  assert.equal(isAllowedBrowserRequest("https://127.0.0.1/"), false);
});
