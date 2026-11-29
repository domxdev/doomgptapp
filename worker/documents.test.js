import test from "node:test";
import assert from "node:assert/strict";
import { MAX_CHAT_DOCUMENT_TEXT, normalizeChatDocuments } from "./documents.js";

test("accepts documents, source files, and binary metadata", () => {
  assert.deepEqual(normalizeChatDocuments([
    { name: "notes.txt", text: "Some notes." },
    { name: "report.docx", text: "Document text." },
    { name: "scan.pdf", text: "Extracted text." },
    { name: "legacy.doc", text: "Old Word text." },
    { name: "memo.rtf", text: "Rich text." },
  ]), [
    { name: "notes.txt", text: "Some notes." },
    { name: "report.docx", text: "Document text." },
    { name: "scan.pdf", text: "Extracted text." },
    { name: "legacy.doc", text: "Old Word text." },
    { name: "memo.rtf", text: "Rich text." },
  ]);
  assert.deepEqual(normalizeChatDocuments([{ name: "paper.odt", text: "Open document text." }]), [
    { name: "paper.odt", text: "Open document text." },
  ]);
  assert.deepEqual(normalizeChatDocuments([
    { name: "app.js", text: "const value = 42;" },
    { name: "page.html", text: "<h1>Hello</h1>" },
    { name: "image.png", text: "Binary file not analyzed. MIME type: image/png; size: 512 bytes." },
  ]), [
    { name: "app.js", text: "const value = 42;" },
    { name: "page.html", text: "<h1>Hello</h1>" },
    { name: "image.png", text: "Binary file not analyzed. MIME type: image/png; size: 512 bytes." },
  ]);
  assert.deepEqual(normalizeChatDocuments([{ name: "README", text: "No extension needed." }]), [
    { name: "README", text: "No extension needed." },
  ]);
  assert.deepEqual(normalizeChatDocuments(undefined), []);
});

test("rejects empty, unsafe, or oversized file context", () => {
  assert.equal(normalizeChatDocuments([{ name: "../report.pdf", text: "text" }]), null);
  assert.equal(normalizeChatDocuments([{ name: "empty.txt", text: "  " }]), null);
  assert.equal(normalizeChatDocuments([{ name: "large.txt", text: "x".repeat(MAX_CHAT_DOCUMENT_TEXT + 1) }]), null);
  assert.equal(normalizeChatDocuments([
    { name: "first.txt", text: "x".repeat(MAX_CHAT_DOCUMENT_TEXT / 2) },
    { name: "second.txt", text: "x".repeat(MAX_CHAT_DOCUMENT_TEXT / 2 + 1) },
  ]), null);
  assert.equal(normalizeChatDocuments(Array.from({ length: 6 }, (_, index) => ({
    name: `file-${index}.txt`,
    text: "text",
  }))), null);
});
