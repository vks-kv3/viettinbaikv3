/* Đọc file PDF ngay trên trình duyệt (dùng pdf.js của Mozilla, nằm sẵn trong thư mục lib).
   - PDF có chữ: lấy chữ.
   - PDF scan (ảnh chụp, gần như không có chữ): chụp các trang thành ảnh để AI tự đọc. */
(function () {
  "use strict";
  let libPromise = null;
  function lib() {
    if (!libPromise) {
      const base = document.baseURI;
      libPromise = import(new URL("lib/pdf.min.js", base).href).then((m) => {
        m.GlobalWorkerOptions.workerSrc = new URL("lib/pdf.worker.min.js", base).href;
        return m;
      });
    }
    return libPromise;
  }

  async function pageText(page) {
    const tc = await page.getTextContent();
    let out = "";
    for (const it of tc.items) {
      if (typeof it.str !== "string") continue;
      out += it.str;
      out += it.hasEOL ? "\n" : (it.str && !/\s$/.test(it.str) ? " " : "");
    }
    return out.replace(/[ \t]+\n/g, "\n").replace(/[ \t]{2,}/g, " ").trim();
  }

  async function renderPage(page, maxW) {
    const v1 = page.getViewport({ scale: 1 });
    const scale = Math.min(2.2, maxW / v1.width);
    const vp = page.getViewport({ scale });
    const c = document.createElement("canvas");
    c.width = Math.round(vp.width); c.height = Math.round(vp.height);
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, canvas: c, viewport: vp }).promise;
    return await new Promise((res) => c.toBlob(res, "image/jpeg", 0.85));
  }

  window.PdfReader = {
    /** Trả về { text, pageBlobs, pages, scanned } */
    async read(file, opts) {
      opts = opts || {};
      const maxPages = opts.maxPages || 60, maxScan = opts.maxScan || 6;
      const pdfjs = await lib();
      let pdf, task;
      try {
        task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false });
        pdf = await task.promise;
      } catch (e) {
        if (e && e.name === "PasswordException") throw new Error("File PDF đang đặt mật khẩu, không đọc được.");
        throw new Error("Không đọc được file PDF này (" + (e && e.message || e) + ").");
      }
      const n = Math.min(pdf.numPages, maxPages);
      const texts = [];
      for (let i = 1; i <= n; i++) texts.push(await pageText(await pdf.getPage(i)));
      // nối các dòng bị ngắt giữa câu (do khổ giấy) thành đoạn liền
      const text = texts.filter(Boolean).join("\n\n")
        .replace(/([^.!?:;\n])\n(?=[a-zà-ỹđ0-9(“"])/g, "$1 ");
      // ít chữ trên mỗi trang => coi là bản scan, chụp trang thành ảnh để AI đọc
      const scanned = text.replace(/\s/g, "").length < 60 * n;
      const pageBlobs = [];
      if (scanned) {
        for (let i = 1; i <= Math.min(n, maxScan); i++) pageBlobs.push(await renderPage(await pdf.getPage(i), 1400));
      }
      const pages = pdf.numPages;
      try { await task.destroy(); } catch {}
      return { text: scanned ? "" : text, pageBlobs, pages, scanned };
    },
  };
})();
