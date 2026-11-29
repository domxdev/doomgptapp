import test from "node:test";
import assert from "node:assert/strict";
import { normalizeBrowserAgentAction } from "./index.js";

const page = {
  elements: [
    { id: "1", fillable: true },
    { id: "2", fillable: false },
  ],
};

test("accepts only HTTPS public destinations and page snapshot controls", () => {
  assert.deepEqual(
    normalizeBrowserAgentAction({ name: "navigate", arguments: { url: "https://example.com" } }, page),
    { name: "navigate", url: "https://example.com" },
  );
  assert.equal(
    normalizeBrowserAgentAction({ name: "navigate", arguments: { url: "https://127.0.0.1" } }, page),
    null,
  );
  assert.deepEqual(
    normalizeBrowserAgentAction({ name: "click_element", arguments: { id: "1" } }, page),
    { name: "click_element", id: "1" },
  );
  assert.equal(
    normalizeBrowserAgentAction({ name: "click_element", arguments: { id: "8" } }, page),
    null,
  );
});

test("rejects sensitive or oversized field-entry tool calls", () => {
  assert.equal(
    normalizeBrowserAgentAction({ name: "fill_element", arguments: { id: "2", value: "private" } }, page),
    null,
  );
  assert.equal(
    normalizeBrowserAgentAction({ name: "fill_element", arguments: { id: "1", value: "x".repeat(501) } }, page),
    null,
  );
  assert.deepEqual(
    normalizeBrowserAgentAction({ name: "fill_element", arguments: { id: "1", value: "search words" } }, page),
    { name: "fill_element", id: "1", value: "search words" },
  );
});
