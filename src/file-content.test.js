import test from "node:test";
import assert from "node:assert/strict";
import { decodeTextContent } from "./file-content.js";

test("decodes UTF-8 and UTF-16 text files", () => {
  assert.equal(decodeTextContent(new TextEncoder().encode("const value = 42;").buffer), "const value = 42;");
  assert.equal(
    decodeTextContent(new TextEncoder().encode("\ufeff<html>Hi</html>").buffer),
    "<html>Hi</html>",
  );
  assert.equal(
    decodeTextContent(new Uint8Array([0xff, 0xfe, 0x68, 0x00, 0x69, 0x00]).buffer),
    "hi",
  );
});

test("identifies binary or invalid UTF-8 content", () => {
  assert.equal(decodeTextContent(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00]).buffer), null);
  assert.equal(decodeTextContent(new Uint8Array([0xff, 0xfe, 0x00]).buffer), null);
});
