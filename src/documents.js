import pdfWorkerSrc from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { decodeTextContent } from "./file-content.js";

export const MAX_DOCUMENT_COUNT = 5;
export const MAX_DOCUMENT_SIZE = 10 * 1024 * 1024;
export const MAX_DOCUMENT_TEXT_LENGTH = 40_000;

const OFFICE_DOCUMENT_EXTENSIONS = new Set(["pdf", "docx", "rtf", "odt"]);

export async function extractFileContext(file) {
  const extension = file.name.toLowerCase().split(".").pop();
  let text;
  if (extension === "doc") {
    const { parseMsDoc, renderMsDoc } = await import("@file-viewer/doc");
    const parsed = parseMsDoc(await file.arrayBuffer());
    const html = renderMsDoc(parsed).html;
    const body = new DOMParser().parseFromString(html, "text/html").body;
    text = body.innerText || body.textContent || "";
  } else if (OFFICE_DOCUMENT_EXTENSIONS.has(extension)) {
    const { OfficeParser } = await import("officeparser/slim");
    const ast = await OfficeParser.parseOffice(file, {
      allowRemoteAssets: false,
      extractAttachments: false,
      ocr: false,
      pdfWorkerSrc,
    });
    const extracted = await ast.to("text", {
      includeImages: false,
      textConfig: { preserveLayout: false, renderNotes: false },
    });
    if (typeof extracted.value !== "string") {
      throw new Error("The document text could not be extracted.");
    }
    text = extracted.value;
  } else {
    text = decodeTextContent(await file.arrayBuffer());
    if (text === null) {
      const mimeType = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(file.type)
        ? file.type.toLowerCase()
        : "unknown";
      return {
        text: `Binary file not analyzed. MIME type: ${mimeType}; size: ${file.size} bytes.`,
        binary: true,
      };
    }
  }

  const normalized = text.replace(/\u0000/g, "").replace(/\r\n?/g, "\n").trim();
  if (!normalized) {
    throw new Error("No readable text found. Scanned PDFs without selectable text are not supported.");
  }
  return { text: normalized, binary: false };
}
