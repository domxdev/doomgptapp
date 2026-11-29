import pdfWorkerSrc from "pdfjs-dist/build/pdf.worker.min.mjs?url";

export const MAX_DOCUMENT_COUNT = 5;
export const MAX_DOCUMENT_SIZE = 10 * 1024 * 1024;
export const MAX_DOCUMENT_TEXT_LENGTH = 40_000;

const DOCUMENT_EXTENSIONS = new Set(["pdf", "doc", "docx", "txt", "rtf", "odt"]);

export function getDocumentExtension(fileName) {
  const extension = fileName.toLowerCase().split(".").pop();
  return DOCUMENT_EXTENSIONS.has(extension) ? extension : "";
}

export async function extractDocumentText(file) {
  const extension = getDocumentExtension(file.name);
  if (!extension) throw new Error("Only PDF, Word, text, RTF, and ODT documents are supported.");

  let text;
  if (extension === "txt") {
    text = await file.text();
  } else if (extension === "doc") {
    const { parseMsDoc, renderMsDoc } = await import("@file-viewer/doc");
    const parsed = parseMsDoc(await file.arrayBuffer());
    const html = renderMsDoc(parsed).html;
    const body = new DOMParser().parseFromString(html, "text/html").body;
    text = body.innerText || body.textContent || "";
  } else {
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
  }

  const normalized = text.replace(/\u0000/g, "").replace(/\r\n?/g, "\n").trim();
  if (!normalized) {
    throw new Error("No readable text found. Scanned PDFs without selectable text are not supported.");
  }
  return normalized;
}
