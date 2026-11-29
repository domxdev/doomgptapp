export const MAX_CHAT_DOCUMENTS = 5;
export const MAX_CHAT_DOCUMENT_TEXT = 40_000;

const SUPPORTED_DOCUMENT_EXTENSIONS = new Set(["pdf", "doc", "docx", "txt", "rtf", "odt"]);

export function normalizeChatDocuments(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_CHAT_DOCUMENTS) return null;

  let totalTextLength = 0;
  const documents = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const name = typeof item.name === "string" ? item.name.trim() : "";
    const text = typeof item.text === "string" ? item.text.trim() : "";
    const extension = name.split(".").pop()?.toLowerCase();
    if (!name || name.length > 255 || /[\\/\u0000-\u001f\u007f]/.test(name)
      || !SUPPORTED_DOCUMENT_EXTENSIONS.has(extension) || !text) {
      return null;
    }

    totalTextLength += text.length;
    if (totalTextLength > MAX_CHAT_DOCUMENT_TEXT) return null;
    documents.push({ name, text });
  }
  return documents;
}
