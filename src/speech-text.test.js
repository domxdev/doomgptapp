import assert from "node:assert/strict";
import test from "node:test";
import { getSpeechText } from "./speech-text.js";

test("omits fenced code while preserving surrounding text", () => {
  const markdown = "Before the code.\n\n```javascript\nconst answer = 42;\n```\n\nAfter the code.";

  assert.equal(getSpeechText(markdown), "Before the code.\n\nAfter the code.");
});

test("omits tilde fences and unclosed code fences", () => {
  assert.equal(getSpeechText("Read this.\n~~~py\nprint('hidden')\n~~~"), "Read this.");
  assert.equal(getSpeechText("Read this.\n```\nhidden code"), "Read this.");
});

test("omits indented code blocks", () => {
  assert.equal(getSpeechText("Read this.\n\n    hidden code\n    more code\n\nRead this too."), "Read this.\n\nRead this too.");
});

test("returns an empty string when the message contains only code", () => {
  assert.equal(getSpeechText("```js\nconsole.log('hidden');\n```"), "");
});
