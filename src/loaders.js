import path from "node:path";
// Import the library entry directly: pdf-parse's index.js runs a debug harness under ESM.
import pdfParse from "pdf-parse/lib/pdf-parse.js";
import mammoth from "mammoth";

export const SUPPORTED_EXTENSIONS = [".pdf", ".docx", ".txt", ".md", ".markdown", ".csv", ".json", ".html", ".htm"];

/**
 * Extract plain text from a document buffer.
 * Returns an array of { text, page } sections (page is null when the format has no pages).
 */
export async function loadDocument(buffer, filename) {
  const ext = path.extname(filename).toLowerCase();

  switch (ext) {
    case ".pdf": {
      const pages = [];
      await pdfParse(buffer, {
        // Called once per page; collect text per page so answers can cite page numbers.
        pagerender: async (pageData) => {
          const content = await pageData.getTextContent();
          let lastY;
          let text = "";
          for (const item of content.items) {
            text += lastY === undefined || lastY === item.transform[5] ? item.str : "\n" + item.str;
            lastY = item.transform[5];
          }
          pages.push({ text, page: pageData.pageIndex + 1 });
          return text;
        },
      });
      return pages.sort((a, b) => a.page - b.page);
    }
    case ".docx": {
      const { value } = await mammoth.extractRawText({ buffer });
      return [{ text: value, page: null }];
    }
    case ".html":
    case ".htm": {
      const text = buffer
        .toString("utf8")
        .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/&nbsp;/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">");
      return [{ text, page: null }];
    }
    default:
      if (!SUPPORTED_EXTENSIONS.includes(ext)) {
        throw new Error(`Unsupported file type "${ext}". Supported: ${SUPPORTED_EXTENSIONS.join(", ")}`);
      }
      return [{ text: buffer.toString("utf8"), page: null }];
  }
}
