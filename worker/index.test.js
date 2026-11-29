import test from "node:test";
import assert from "node:assert/strict";
import {
  isAllowedBrowserUrl,
  isPublicAddress,
  handleBrowserAgentRequest,
  normalizeBrowserAgentAction,
} from "./browser-agent.js";

const page = {
  elements: [
    { id: "1", fillable: true, label: "Search", href: "" },
    { id: "2", fillable: false, label: "Pay", href: "" },
    { id: "3", fillable: false, label: "Continue", href: "https://example.com/continue" },
    { id: "4", fillable: false, label: "Email", href: "mailto:hello@example.com" },
    { id: "5", fillable: false, label: "Username", href: "" },
    { id: "6", fillable: false, label: "Payment details", href: "" },
  ],
};

test("accepts only HTTPS public destinations and page snapshot controls", () => {
  assert.equal(isAllowedBrowserUrl("https://youtube.com"), true);
  assert.equal(isAllowedBrowserUrl("http://youtube.com"), false);
  assert.equal(isAllowedBrowserUrl("https://127.0.0.1"), false);
  assert.equal(isAllowedBrowserUrl("https://service.internal"), false);
  assert.deepEqual(
    normalizeBrowserAgentAction({ name: "navigate", arguments: { url: "https://example.com" } }, page),
    { name: "navigate", url: "https://example.com" },
  );
  assert.equal(
    normalizeBrowserAgentAction({ name: "navigate", arguments: { url: "https://127.0.0.1" } }, page),
    null,
  );
  assert.equal(
    normalizeBrowserAgentAction({ name: "navigate", arguments: { url: `https://${"a".repeat(2050)}.com` } }, page),
    null,
  );
  assert.deepEqual(
    normalizeBrowserAgentAction({ name: "click_element", arguments: { id: "1" } }, page),
    { name: "click_element", id: "1", expectedLabel: "Search", expectedHref: "" },
  );
  assert.deepEqual(
    normalizeBrowserAgentAction({ name: "click_element", arguments: { id: "3" } }, page),
    {
      name: "click_element",
      id: "3",
      expectedLabel: "Continue",
      expectedHref: "https://example.com/continue",
    },
  );
  assert.equal(
    normalizeBrowserAgentAction({ name: "click_element", arguments: { id: "8" } }, page),
    null,
  );
  assert.equal(
    normalizeBrowserAgentAction({ name: "click_element", arguments: { id: "4" } }, page),
    null,
  );
  assert.deepEqual(
    normalizeBrowserAgentAction({
      type: "function",
      function: { name: "click_element", arguments: JSON.stringify({ id: "3" }) },
    }, page),
    {
      name: "click_element",
      id: "3",
      expectedLabel: "Continue",
      expectedHref: "https://example.com/continue",
    },
  );
});

test("rejects sensitive or oversized field-entry tool calls", () => {
  assert.equal(isPublicAddress("127.0.0.1"), false);
  assert.equal(isPublicAddress("10.20.30.40"), false);
  assert.equal(isPublicAddress("169.254.1.1"), false);
  assert.equal(isPublicAddress("::1"), false);
  assert.equal(isPublicAddress("fe80::1"), false);
  assert.equal(isPublicAddress("2606:4700:4700::1111"), true);
  assert.equal(
    normalizeBrowserAgentAction({ name: "fill_element", arguments: { id: "2", value: "private" } }, page),
    null,
  );
  assert.equal(
    normalizeBrowserAgentAction({ name: "fill_element", arguments: { id: "5", value: "account" } }, page),
    null,
  );
  assert.equal(
    normalizeBrowserAgentAction({ name: "fill_element", arguments: { id: "6", value: "account" } }, page),
    null,
  );
  assert.equal(
    normalizeBrowserAgentAction({ name: "fill_element", arguments: { id: "1", value: "x".repeat(501) } }, page),
    null,
  );
  assert.deepEqual(
    normalizeBrowserAgentAction({ name: "fill_element", arguments: { id: "1", value: "search words" } }, page),
    {
      name: "fill_element",
      id: "1",
      value: "search words",
      expectedLabel: "Search",
      expectedHref: "",
    },
  );
});

test("reports a missing Cloudflare Browser Run binding", async () => {
  const response = await handleBrowserAgentRequest(
    new Request("https://doomgpt.example/api/browser-agent/open", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: "https://www.youtube.com", consent: true }),
    }),
    {},
    { id: "user-1" },
    "/api/browser-agent/open",
  );
  assert.equal(response.status, 503);
  assert.match((await response.json()).error, /Browser Run is not configured/);
});
