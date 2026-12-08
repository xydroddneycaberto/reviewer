import { chunkText, csvSections, slideNum, slideText, ext } from "./text-utils.js";
const LIBS = { mammoth: "https://cdn.jsdelivr.net/npm/mammoth@1.8.0/mammoth.browser.min.js", jszip: "https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js", tess: "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js" };
const PDFJS = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.4.168/build/";
const OCR_PAGE_CAP = 30;
const loadScript = (src) => new Promise((res, rej) => {
  if (document.querySelector(`script[src="${src}"]`)) return res();
  const s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = () => rej(new Error("Could not load a required library. Check your connection and try again."));
  document.head.append(s);
});
let pdfjs;
async function getPdfjs() {
  if (pdfjs) return pdfjs;
  pdfjs = await import(PDFJS + "pdf.min.mjs");
  const blob = await (await fetch(PDFJS + "pdf.worker.min.mjs")).blob(); // same-origin blob avoids cross-origin worker block
  pdfjs.GlobalWorkerOptions.workerSrc = URL.createObjectURL(blob);
  return pdfjs;
}
async function ocr(image, say) {
  await loadScript(LIBS.tess); say?.("Running OCR");
  const { data } = await window.Tesseract.recognize(image, "eng");
  return data.text;
}
// Returns [{ref, content}] with page/slide/section references. Throws a readable Error on failure.
export async function extractSections(file, say) {
  const e = ext(file.name);
  if (e === "txt") return chunkText(await file.text(), "Text");
  if (e === "csv") return csvSections(await file.text());
  if (["png", "jpg", "jpeg", "webp"].includes(e)) return chunkText(await ocr(file, say), "Image (OCR)");
  if (e === "docx") {
    await loadScript(LIBS.mammoth);
    return chunkText((await window.mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() })).value, "Section");
  }
  if (e === "pptx") {
    await loadScript(LIBS.jszip);
    const z = await window.JSZip.loadAsync(file), out = [];
    const names = Object.keys(z.files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => slideNum(a) - slideNum(b));
    for (const n of names) { const t = slideText(await z.files[n].async("string")); if (t.trim()) out.push(...chunkText(t, `Slide ${slideNum(n)}`)); }
    return out;
  }
  if (e === "pdf") {
    const lib = await getPdfjs(), pdf = await lib.getDocument({ data: await file.arrayBuffer() }).promise, out = [];
    let ocrCount = 0;
    for (let i = 1; i <= pdf.numPages; i++) {
      say?.(`Reading page ${i} of ${pdf.numPages}`);
      const page = await pdf.getPage(i);
      let t = (await page.getTextContent()).items.map((x) => x.str).join(" ").trim();
      if (t.length < 20 && ocrCount < OCR_PAGE_CAP) {
        ocrCount++; const vp = page.getViewport({ scale: 2 }), c = document.createElement("canvas");
        c.width = vp.width; c.height = vp.height;
        await page.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise;
        t = (await ocr(c, say)).trim();
      }
      if (t) out.push(...chunkText(t, `Page ${i}`));
    }
    return out;
  }
  throw new Error("Unsupported file type.");
}
