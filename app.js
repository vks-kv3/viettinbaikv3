/* Viết tin bài – VKSND khu vực 3 – Quảng Trị
   Chạy hoàn toàn trên trình duyệt; gọi AI Gemini bằng khóa của người dùng (lưu ở localStorage). */
(function () {
  "use strict";
  const D = window.TB_DATA;
  const $ = (s) => document.querySelector(s);
  const DEFAULT_MODEL = "gemini-3.8-flash";
  const LS = {
    get(k, d) { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  };

  const state = {
    mode: "viet",
    images: [],        // {name, dataUrl, b64, w, h}
    docs: [],          // {name, text}
    editImages: [],    // ảnh lấy ra từ file .docx cần sửa
    editPages: [],     // trang scan của bài cần sửa (PDF scan)
    result: null,      // {title, paragraphs, captions, image_order, notes, corrections}
    usedImages: [],    // ảnh dùng trong bài theo thứ tự
    lastRequest: null,
  };

  /* ---------- Quy tắc viết (gộp từ plugin Tin bài VKSND KV3) ---------- */
  const RULES = `
Bạn là cán bộ Tổ tuyên truyền của Viện kiểm sát nhân dân khu vực 3 – Quảng Trị, viết tin bài đăng cổng thông tin của đơn vị.

QUY TẮC BẮT BUỘC (ưu tiên cao nhất, cao hơn cả bài mẫu):
1. Độ dài mặc định: bài GỌN 3–4 đoạn (khoảng 250–350 chữ), đủ mở bài – thân bài – kết bài, súc tích, không lặp ý, không kể lể chi tiết phụ (trừ khi yêu cầu độ dài khác).
2. Thành phần đoàn / người tham dự đặt NGAY Ở ĐẦU BÀI: gộp vào cuối đoạn mở bài (với bài gọn) hoặc là đoạn 2. Không bao giờ đặt thành phần sau phần bối cảnh, sự việc. Sự việc xảy ra trước buổi làm việc thì kể sau, mở bằng "Trước đó, ngày …".
3. Bắt buộc có ĐOẠN KẾT riêng ở cuối: nêu hiệu quả, kết quả cụ thể mà việc làm của VKSND khu vực 3 mang lại (gắn với dữ kiện trong bài), ý nghĩa, vai trò của Viện kiểm sát, phương hướng "Thời gian tới, VKSND khu vực 3 tiếp tục …". Không kết thúc bài ở đoạn thuật kết quả.
4. KHÔNG BỊA DỮ KIỆN: không tự thêm số liệu, tên người, số văn bản, điều luật, mức án, ngày tháng, kết quả mà người dùng không đưa. Câu đánh giá, ý nghĩa thì được viết theo khuôn quen thuộc của đơn vị. Dữ kiện phụ còn thiếu thì viết chung ("Vừa qua", "cùng các đồng chí Kiểm sát viên") và ghi vào notes để người dùng bổ sung.
5. ẨN DANH: bị can, bị cáo, bị hại, người làm chứng, đương sự, người phản ánh, trẻ em đều viết tắt họ tên (N.T.D), rà toàn bài không để sót tên thật. Tránh nêu chi tiết đời tư nhạy cảm của đương sự (quan hệ vợ chồng, nghi ngờ huyết thống…); viết khái quát.
6. Không xem ảnh để đoán tên người. Chỉ dùng chi tiết trong ảnh khi thật rõ (băng rôn, biển tên cơ quan, bối cảnh).
7. Tên đơn vị: lần đầu "Viện kiểm sát nhân dân khu vực 3 – Quảng Trị", các lần sau "VKSND khu vực 3". Chữ "khu vực" viết thường.
8. Ảnh: chọn ảnh rõ nét, đúng trọng tâm nhất làm ảnh đầu (sẽ đặt ngay sau đoạn 1). Tối đa 4 ảnh. Mỗi ảnh một chú thích ngắn, mô tả đúng hoạt động.
9. Văn bản thuần, không dùng markdown, không dùng dấu * hay #. Tít không có dấu chấm cuối.
10. Tít bài mặc định viết IN HOA toàn bộ (ví dụ "VKSND KHU VỰC 3 KIỂM SÁT TRỰC TIẾP CÔNG TÁC THI HÀNH ÁN HÌNH SỰ TẠI UBND XÃ NAM GIANH"), trừ khi người dùng yêu cầu khác.

ĐẦU RA: trả về đúng một đối tượng JSON:
{
 "title": "tít bài",
 "paragraphs": ["đoạn 1", "đoạn 2", ...],
 "image_order": [chỉ số các ảnh được chọn, tính từ 0, ảnh quan trọng nhất trước],
 "captions": ["chú thích cho từng ảnh theo đúng thứ tự image_order"],
 "notes": ["điều người dùng cần kiểm tra hoặc bổ sung; để trống nếu không có"],
 "corrections": [{"goc":"…","sua":"…","lydo":"…"}]   // chỉ dùng khi SỬA BÀI, còn lại để []
}
Đoạn có tiêu đề phụ (chỉ bài chuyên đề) thì viết thành phần tử riêng bắt đầu bằng "##" ví dụ "## Ưu điểm nổi bật".
`;

  // Chọn bài mẫu gần nhất theo nội dung (thay vì gửi cả 25 bài) để AI đọc ít hơn, viết nhanh hơn
  const norm = (s) => String(s).toLowerCase().normalize("NFC").replace(/[^\p{L}\p{N}\s]/gu, " ");
  function pickSamples(text, n) {
    const words = new Set(norm(text).split(/\s+/).filter((w) => w.length > 1));
    const bigrams = new Set(); const ws = norm(text).split(/\s+/).filter(Boolean);
    for (let i = 0; i < ws.length - 1; i++) bigrams.add(ws[i] + " " + ws[i + 1]);
    const scored = D.samples.map((s, i) => {
      const t = norm(s.title), body = norm(s.text);
      let sc = 0;
      for (const b of bigrams) { if (t.includes(b)) sc += 6; else if (body.includes(b)) sc += 1; }
      return { i, sc };
    }).sort((x, y) => y.sc - x.sc);
    return scored.slice(0, n).map((x) => x.i);
  }
  function systemPrompt(sampleIdx, hint) {
    let samples;
    if (Array.isArray(sampleIdx)) samples = sampleIdx.map((i) => D.samples[i]);
    else if (sampleIdx >= 0) samples = [D.samples[sampleIdx]];
    else samples = pickSamples(hint || "", 2).map((i) => D.samples[i]);
    const sTxt = samples.map((s) => `### Bài mẫu – ${s.title}\n${s.text}`).join("\n\n");
    return RULES +
      "\n\n===== CẨM NANG PHONG CÁCH CỦA ĐƠN VỊ =====\n" + D.phongCach +
      "\n\n===== DANH MỤC THAM CHIẾU (lãnh đạo, địa bàn, căn cứ pháp lý, lỗi hay gặp) =====\n" + D.danhMuc +
      "\n\n===== BÀI MẪU ĐÃ ĐĂNG (bám khung, giọng văn; nhưng độ dài và vị trí thành phần, đoạn kết theo QUY TẮC BẮT BUỘC) =====\n" + sTxt;
  }

  /* ---------- Giao diện ---------- */
  function initSelect() {
    const sel = $("#loaiTin");
    sel.innerHTML = '<option value="-1">Tự nhận diện theo nội dung</option>' +
      D.samples.map((s, i) => `<option value="${i}">${i + 1}. ${esc(s.title)}</option>`).join("");
  }
  function esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }
  function status(msg, cls) { const el = $("#status"); el.textContent = msg || ""; el.className = "status " + (cls || ""); }

  document.querySelectorAll(".tab").forEach((t) => t.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((x) => x.classList.remove("active"));
    t.classList.add("active");
    state.mode = t.dataset.mode;
    $("#modeViet").hidden = state.mode !== "viet";
    $("#modeSua").hidden = state.mode !== "sua";
    $("#btnRun").textContent = state.mode === "viet" ? "✍ Viết bài" : "🔍 Sửa bài";
  }));

  // Cài đặt
  const dlg = $("#dlgSettings");
  $("#btnSettings").onclick = () => { $("#apiKey").value = LS.get("tb_key", ""); $("#model").value = getModel(); dlg.showModal(); };
  $("#btnSaveKey").onclick = async () => {
    LS.set("tb_key", $("#apiKey").value.trim()); LS.set("tb_model3", $("#model").value || DEFAULT_MODEL); LS.set("tb_bad2", "{}");
    status("Đang kiểm tra khóa…", "busy");
    const list = await listModels(true);
    if (!list) { status("Không kiểm tra được khóa. Kiểm tra lại khóa hoặc mạng Internet.", "err"); return; }
    const ok = PREF.filter((m) => list.includes(m));
    const sel = $("#model").value;
    status("Khóa hợp lệ. " + (list.includes(sel) ? "Dùng " + sel + "." : sel + " không có với khóa này – trang sẽ tự dùng " + (ok[0] || "bản Flash mới nhất") + ".") );
  };

  /* ---------- Ảnh ---------- */
  function loadImage(file) {
    return new Promise((res, rej) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const max = 1600;
        let w = img.naturalWidth, h = img.naturalHeight;
        const k = Math.min(1, max / Math.max(w, h));
        w = Math.round(w * k); h = Math.round(h * k);
        const c = document.createElement("canvas"); c.width = w; c.height = h;
        c.getContext("2d").drawImage(img, 0, 0, w, h);
        const dataUrl = c.toDataURL("image/jpeg", 0.88);
        URL.revokeObjectURL(url);
        // bản nhỏ 1024px gửi cho AI (nhanh hơn), bản 1600px giữ cho file Word
        const k2 = Math.min(1, 1024 / Math.max(w, h));
        const c2 = document.createElement("canvas"); c2.width = Math.round(w * k2); c2.height = Math.round(h * k2);
        c2.getContext("2d").drawImage(c, 0, 0, c2.width, c2.height);
        res({ name: file.name, dataUrl, b64: dataUrl.split(",")[1], aiB64: c2.toDataURL("image/jpeg", 0.8).split(",")[1], w, h });
      };
      img.onerror = () => { URL.revokeObjectURL(url); rej(new Error("Không đọc được ảnh " + file.name)); };
      img.src = url;
    });
  }
  function renderThumbs() {
    $("#anhPreview").innerHTML = state.images.map((im, i) =>
      `<figure><img src="${im.dataUrl}" title="Ảnh ${i + 1}: ${esc(im.name)}"><button data-i="${i}" title="Bỏ ảnh">×</button></figure>`).join("");
    $("#anhPreview").querySelectorAll("button").forEach((b) => b.onclick = () => { state.images.splice(+b.dataset.i, 1); renderThumbs(); });
  }
  $("#fileAnh").onchange = async (e) => {
    for (const f of e.target.files) { try { state.images.push(await loadImage(f)); } catch (err) { status(err.message, "err"); } }
    e.target.value = ""; renderThumbs();
  };

  /* ---------- Đọc .docx / .txt ---------- */
  async function readDocx(file) {
    const zip = await JSZip.loadAsync(file);
    const xml = await zip.file("word/document.xml").async("string");
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
    const paras = [];
    for (const p of doc.getElementsByTagNameNS(W, "p")) {
      let t = "";
      for (const n of p.getElementsByTagNameNS(W, "*")) {
        if (n.localName === "t") t += n.textContent;
        else if (n.localName === "tab") t += "\t";
        else if (n.localName === "br") t += "\n";
      }
      if (t.trim()) paras.push(t.trim());
    }
    // ảnh trong file
    const imgs = [];
    const media = Object.keys(zip.files).filter((k) => /^word\/media\/.+\.(jpe?g|png|gif|bmp|webp)$/i.test(k)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    for (const k of media) {
      const blob = await zip.file(k).async("blob");
      try { imgs.push(await loadImage(new File([blob], k.split("/").pop(), { type: "image/" + (k.split(".").pop().toLowerCase().replace("jpg", "jpeg")) }))); } catch {}
    }
    return { text: paras.join("\n\n"), images: imgs };
  }
  async function readAny(file) {
    if (/\.docx$/i.test(file.name)) return readDocx(file);
    if (/\.doc$/i.test(file.name)) {
      const r = await DocReader.read(file);
      const imgs = [];
      for (const b of r.imageBlobs) { try { imgs.push(await loadImage(new File([b], "anh." + (b.type === "image/png" ? "png" : "jpg"), { type: b.type }))); } catch {} }
      return { text: r.text, images: imgs };
    }
    if (/\.pdf$/i.test(file.name) || file.type === "application/pdf") {
      status("Đang đọc file PDF " + file.name + "…", "busy");
      const r = await PdfReader.read(file);
      const pages = [];
      for (const b of r.pageBlobs) { try { pages.push(await loadImage(new File([b], "trang.jpg", { type: "image/jpeg" }))); } catch {} }
      status(r.scanned ? `PDF ${file.name} là bản scan – AI sẽ đọc ${pages.length}/${r.pages} trang đầu.` : `Đã đọc PDF ${file.name} (${r.pages} trang).`);
      return { text: r.text, images: [], pages, scanned: r.scanned, pageCount: r.pages };
    }
    return { text: await file.text(), images: [] };
  }
  $("#fileTaiLieu").onchange = async (e) => {
    for (const f of e.target.files) {
      try { const r = await readAny(f); state.docs.push({ name: f.name, text: r.text, pages: r.pages || [] }); } catch (err) { status(err.message, "err"); }
    }
    e.target.value = "";
    $("#taiLieuList").innerHTML = state.docs.map((d, i) => `📄 ${esc(d.name)} (${d.pages && d.pages.length && !d.text ? d.pages.length + " trang scan" : d.text.length + " ký tự"}) <a href="#" data-i="${i}">bỏ</a>`).join("<br>");
    $("#taiLieuList").querySelectorAll("a").forEach((a) => a.onclick = (ev) => { ev.preventDefault(); state.docs.splice(+a.dataset.i, 1); $("#fileTaiLieu").onchange({ target: { files: [], value: "" } }); });
  };
  $("#fileBaiGoc").onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const r = await readAny(f);
      $("#baiGoc").value = r.text; state.editImages = r.images; state.editPages = r.scanned ? (r.pages || []) : [];
      $("#baiGocInfo").textContent = r.scanned
        ? `Đã đọc ${f.name}: đây là bản scan, không có chữ để dán vào ô – AI sẽ tự đọc ${state.editPages.length} trang đầu khi bấm Sửa bài.`
        : `Đã đọc ${f.name}` + (r.images.length ? ` – có ${r.images.length} ảnh, sẽ giữ lại trong bài sửa.` : "");
    } catch (err) { status(err.message, "err"); }
    e.target.value = "";
  };

  /* ---------- Gọi Gemini ---------- */
  // Thứ tự ưu tiên khi tự chọn mô hình (bản Flash: nhanh, đủ tốt để viết tin)
  const PREF = ["gemini-3.8-flash", "gemini-3.7-flash", "gemini-3.6-flash", "gemini-3.5-flash", "gemini-flash-latest",
    "gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-2.5-flash", "gemini-flash-lite-latest", "gemini-2.5-flash-lite"];
  const API = "https://generativelanguage.googleapis.com/v1beta/models";
  // Hỏi Google: khóa này dùng được những mô hình nào (lưu 1 ngày)
  async function listModels(force) {
    const key = LS.get("tb_key", "");
    if (!key) return null;
    try {
      const c = JSON.parse(LS.get("tb_models", "null"));
      if (!force && c && c.key === key.slice(-6) && Date.now() - c.t < 864e5) return c.list;
    } catch {}
    try {
      const r = await fetch(API + "?pageSize=1000", { headers: { "x-goog-api-key": key } });
      if (!r.ok) return null;
      const d = await r.json();
      const list = (d.models || []).filter((m) => (m.supportedGenerationMethods || []).includes("generateContent"))
        .map((m) => m.name.replace(/^models\//, ""));
      LS.set("tb_models", JSON.stringify({ key: key.slice(-6), t: Date.now(), list }));
      return list;
    } catch { return null; }
  }
  const badMap = () => { try { return JSON.parse(LS.get("tb_bad2", "{}")) || {}; } catch { return {}; } };
  function markBad(model, ms) { const b = badMap(); b[model] = Date.now() + ms; LS.set("tb_bad2", JSON.stringify(b)); }

  async function callGemini(sys, parts) {
    const chosen = getModel();
    const avail = await listModels();
    const bad = badMap(), now = Date.now();
    let cands = [chosen, ...PREF.filter((m) => m !== chosen)];
    if (avail && avail.length) {
      cands = cands.filter((m) => avail.includes(m));
      // không có bản nào trong danh sách ưu tiên: lấy bản Flash mới nhất khóa này có
      if (!cands.length) cands = avail.filter((m) => /flash/.test(m) && !/image|tts|live|audio|embed/.test(m)).sort().reverse().slice(0, 3);
    }
    const fresh = cands.filter((m) => !(bad[m] > now));
    if (fresh.length) cands = fresh;
    if (!cands.length) throw new Error("Khóa này không dùng được mô hình Gemini nào để viết bài. Kiểm tra lại khóa trong Cài đặt AI.");
    let last, overloaded = 0;
    const tried = [];
    for (const m of cands.slice(0, 8)) {
      tried.push(m);
      // mỗi mô hình: nếu Google báo quá tải tạm thời thì chờ rồi thử lại tối đa 2 lần
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          if (m !== chosen || attempt) busy((attempt ? "Gemini đang quá tải – thử lại lần " + (attempt + 1) + " bằng " : "Đang viết bằng ") + m);
          return await callModel(m, sys, parts);
        } catch (e) {
          last = e;
          if (!e.fallback) throw e;
          if (e.transient && attempt < 2) {
            const wait = attempt ? 6 : 3;
            busy("Gemini (" + m + ") đang quá tải, chờ " + wait + " giây rồi thử lại");
            await new Promise((r) => setTimeout(r, wait * 1000));
            continue;
          }
          if (e.transient) overloaded++;
          // quá tải: tạm bỏ qua 3 phút; hết lượt: 15 phút; không dùng được: 1 ngày
          markBad(m, e.transient ? 180e3 : e.status === 429 ? 900e3 : 864e5);
          break;
        }
      }
    }
    if (overloaded && overloaded === tried.length) {
      throw new Error("Máy chủ Gemini của Google đang quá tải (đã thử " + tried.join(", ") + "). Đây là lỗi tạm thời phía Google, đồng chí chờ 1–2 phút rồi bấm lại, hoặc dùng bản viết bằng Claude.");
    }
    throw last;
  }
  // đồng hồ chạy giây trong dòng trạng thái
  let timer = null, t0 = 0, busyMsg = "";
  function busy(msg) { busyMsg = msg; if (!timer) { t0 = Date.now(); timer = setInterval(tick, 500); } tick(); }
  function tick() { status(busyMsg + " · " + Math.round((Date.now() - t0) / 1000) + " giây", "busy"); }
  function idle() { clearInterval(timer); timer = null; }

  async function callModel(model, sys, parts, noThink) {
    const key = LS.get("tb_key", "");
    if (!key) { $("#btnSettings").click(); throw new Error("Chưa có khóa API. Nhập khóa Gemini trong Cài đặt AI rồi bấm lại."); }
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
    const gc = { responseMimeType: "application/json" };
    if (!model.startsWith("gemini-4")) gc.temperature = 0.4;
    // viết tin bài không cần suy nghĩ lâu: để mức thấp cho nhanh
    if (!noThink) gc.thinkingConfig = { thinkingLevel: "low" };
    const body = { systemInstruction: { parts: [{ text: sys }] }, contents: [{ role: "user", parts }], generationConfig: gc };
    let resp;
    try {
      resp = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": key }, body: JSON.stringify(body) });
    } catch { throw new Error("Không kết nối được tới Google Gemini. Kiểm tra mạng Internet."); }
    if (!resp.ok) {
      const data = await resp.json().catch(() => ({}));
      const m = (Array.isArray(data) ? data[0] : data)?.error?.message || resp.statusText;
      if (resp.status === 400 && !noThink && /thinking/i.test(m)) return callModel(model, sys, parts, true);
      const fail = (msg, fb) => { const er = new Error(msg); er.fallback = fb; er.status = resp.status;
        er.transient = resp.status >= 500 || /high demand|overloaded|unavailable|try again later/i.test(m); return er; };
      if (resp.status >= 500 || /high demand|overloaded/i.test(m)) throw fail("Gemini (" + model + ") đang quá tải tạm thời. (Google: " + m + ")", true);
      if (resp.status === 400 && /API key/i.test(m)) throw fail("Khóa API không đúng. Kiểm tra lại trong Cài đặt AI.", false);
      if (resp.status === 429) throw fail("Mô hình " + model + " đã hết lượt dùng trong phút/ngày. Chờ một lát rồi thử lại. (Google: " + m + ")", true);
      if (resp.status === 404) throw fail("Khóa này không dùng được mô hình " + model + ". (Google: " + m + ")", true);
      if (resp.status === 403 || /free tier|billing|quota|not available|not supported/i.test(m)) throw fail("Mô hình " + model + " không dùng được với khóa này. (Google: " + m + ")", true);
      throw fail("Lỗi từ Gemini (" + model + "): " + m, resp.status >= 500);
    }
    // đọc dần kết quả (stream) để báo tiến độ
    const reader = resp.body.getReader(), dec = new TextDecoder();
    let buf = "", txt = "", blocked = "";
    busy("AI đang viết (" + model + ")");
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line.startsWith("data:")) continue;
        try {
          const ev = JSON.parse(line.slice(5));
          for (const p of ev.candidates?.[0]?.content?.parts || []) if (p.text && !p.thought) txt += p.text;
          if (ev.promptFeedback?.blockReason) blocked = ev.promptFeedback.blockReason;
        } catch {}
      }
      if (txt) busyMsg = "AI đang viết (" + model + ") – " + txt.length + " ký tự";
    }
    if (!txt) throw new Error(blocked ? "Nội dung bị bộ lọc của Google chặn. Bớt chi tiết nhạy cảm rồi thử lại." : "AI không trả về nội dung. Bấm lại lần nữa.");
    return parseJSON(txt);
  }
  function parseJSON(t) {
    t = t.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
    try { return JSON.parse(t); } catch {}
    const a = t.indexOf("{"), b = t.lastIndexOf("}");
    if (a >= 0 && b > a) return JSON.parse(t.slice(a, b + 1));
    throw new Error("Không đọc được kết quả AI. Bấm lại lần nữa.");
  }

  function getModel() { return LS.get("tb_model3", DEFAULT_MODEL); }

  const LEN = {
    gon: "Độ dài: GỌN 3–4 đoạn.",
    vua: "Độ dài: 5–6 đoạn, vẫn đủ mở – thân – kết.",
    dai: "Độ dài: bài chuyên đề chi tiết, có thể có tiêu đề phụ (phần tử bắt đầu bằng ##).",
  };

  async function run() {
    const btn = $("#btnRun"); btn.disabled = true;
    try {
      const extra = $("#yeuCau").value.trim();
      const author = $("#tacGia").value.trim() || "VKSND khu vực 3";
      let sys, parts = [], imgs, docPages = [];
      if (state.mode === "viet") {
        const nd = $("#noiDung").value.trim();
        if (!nd && !state.docs.length) throw new Error("Nhập nội dung hoặc chọn tài liệu kèm theo.");
        const idx = +$("#loaiTin").value;
        sys = systemPrompt(idx, nd + " " + state.docs.map((d) => d.text).join(" ").slice(0, 4000));
        imgs = state.images.slice();
        docPages = state.docs.flatMap((d) => d.pages || []).slice(0, 6);
        let prompt = "NHIỆM VỤ: VIẾT TIN BÀI MỚI.\n" +
          (idx >= 0 ? `Loại tin: ${D.samples[idx].title}.\n` : "Tự xác định loại tin phù hợp nhất trong các bài mẫu.\n") +
          LEN[$("#doDai").value] + "\n" + (extra ? "Yêu cầu riêng: " + extra + "\n" : "") +
          `Số ảnh gửi kèm: ${imgs.length} (đánh số 0..${Math.max(0, imgs.length - 1)} theo thứ tự).\n\n` +
          "NỘI DUNG NGƯỜI DÙNG ĐƯA:\n" + (nd || "(không có)") +
          state.docs.map((d) => `\n\n--- TÀI LIỆU: ${d.name} ---\n${d.text || (d.pages && d.pages.length ? "(bản scan – xem các ảnh trang tài liệu gửi kèm)" : "")}`).join("") +
          (docPages.length ? `\n\nSau ${imgs.length} ảnh hoạt động là ${docPages.length} ảnh TRANG TÀI LIỆU SCAN (chỉ số ${imgs.length}..${imgs.length + docPages.length - 1}): đọc kỹ để lấy dữ kiện, KHÔNG chọn các ảnh này vào image_order.` : "");
        parts.push({ text: prompt });
      } else {
        let bai = $("#baiGoc").value.trim();
        if (!bai && !state.editPages.length) throw new Error("Dán bài cần sửa hoặc chọn file Word / PDF.");
        if (!bai) bai = "(Bài gốc là bản scan, nằm trong các ảnh TRANG TÀI LIỆU gửi kèm sau ảnh của bài – hãy đọc chính xác toàn văn rồi sửa.)";
        sys = systemPrompt(-1, bai.slice(0, 4000));
        imgs = state.editImages.slice();
        docPages = state.editPages.slice(0, 6);
        const muc = document.querySelector('input[name="mucSua"]:checked').value;
        const mucTxt = {
          loi: "Mức SỬA LỖI: chỉ sửa chính tả, dấu câu, lặp từ, câu cụt, tên đơn vị, chức danh, viết hoa, ngày tháng, ẩn danh, chỗ tít và thân bài không khớp; giữ giọng tác giả, không viết lại câu đúng. Tuy vậy vẫn bắt buộc: chuyển đoạn thành phần lên đầu nếu đang nằm sau sự việc; bổ sung đoạn kết nêu hiệu quả nếu bài thiếu hoặc sơ sài.",
          bientap: "Mức BIÊN TẬP LẠI: được sắp lại đoạn, viết lại mở bài và kết bài, đặt lại tít theo phong cách đơn vị.",
          gon: "Mức VIẾT GỌN: đưa bài về 3–4 đoạn có mở bài (kèm thành phần) – thân bài – kết bài.",
        }[muc];
        const prompt = "NHIỆM VỤ: SỬA TIN BÀI CÓ SẴN.\n" + mucTxt + "\n" + (muc === "loi" ? "" : LEN[$("#doDai").value] + "\n") +
          (extra ? "Yêu cầu riêng: " + extra + "\n" : "") +
          "Không thêm dữ kiện mới, không đổi số liệu, mức án, tên người. Chỗ mâu thuẫn không rõ bên nào đúng thì giữ nguyên và ghi vào notes. Lỗi lọt tên thật đương sự luôn ghi lên đầu notes.\n" +
          "Ghi từng chỗ sửa vào corrections (gộp lỗi cùng loại). Bài không có lỗi đáng kể thì nói rõ trong notes.\n" +
          `Bài có ${imgs.length} ảnh (đánh số 0..). Dòng tác giả cuối bài (nếu có) KHÔNG đưa vào paragraphs.\n\nBÀI GỐC:\n` + bai;
        parts.push({ text: prompt });
      }
      imgs.slice(0, 8).concat(docPages).forEach((im) => parts.push({ inlineData: { mimeType: "image/jpeg", data: im.aiB64 || im.b64 } }));
      busy("Đang gửi cho AI");
      const r = await callGemini(sys, parts);
      state.lastRequest = { sys, imgs };
      show(r, imgs, author);
      const sec = Math.round((Date.now() - t0) / 1000); idle();
      status("Xong sau " + sec + " giây. Đồng chí đọc lại, bấm vào chữ để sửa nếu cần, rồi tải file Word.");
    } catch (err) {
      idle(); status(err.message, "err");
    } finally { btn.disabled = false; }
  }
  $("#btnRun").onclick = run;

  async function revise() {
    const ask = $("#reviseText").value.trim();
    if (!ask || !state.result) return;
    const btn = $("#btnRevise"); btn.disabled = true;
    try {
      const cur = collect();
      const { sys, imgs } = state.lastRequest;
      const prompt = "NHIỆM VỤ: CHỈNH LẠI BÀI DƯỚI ĐÂY theo yêu cầu của người dùng, vẫn giữ mọi QUY TẮC BẮT BUỘC.\nYêu cầu: " + ask +
        "\n\nBÀI HIỆN TẠI:\nTít: " + cur.title + "\n" + cur.paragraphs.join("\n\n") +
        `\n\nẢnh đang dùng (chỉ số trong danh sách ảnh gửi kèm): ${JSON.stringify(state.result.image_order || [])}; chú thích: ${JSON.stringify(cur.captions)}.` +
        `\nSố ảnh gửi kèm: ${imgs.length}. corrections để [].`;
      const parts = [{ text: prompt }];
      imgs.slice(0, 10).forEach((im) => parts.push({ inlineData: { mimeType: "image/jpeg", data: im.aiB64 || im.b64 } }));
      busy("Đang gửi yêu cầu chỉnh");
      const r = await callGemini(sys, parts);
      show(r, imgs, $("#tacGia").value.trim() || "VKSND khu vực 3");
      $("#reviseText").value = "";
      idle(); status("Đã chỉnh xong.");
    } catch (err) { idle(); status(err.message, "err"); } finally { btn.disabled = false; }
  }
  $("#btnRevise").onclick = revise;
  $("#reviseText").addEventListener("keydown", (e) => { if (e.key === "Enter") revise(); });

  /* ---------- Hiển thị ---------- */
  // Tít in hoa toàn bộ (giữ dấu tiếng Việt); bỏ chọn "Tít in hoa" trong Tùy chọn thêm nếu muốn giữ nguyên
  function upTitle(s) { return $("#titUpper")?.checked === false ? s : String(s).toLocaleUpperCase("vi"); }
  function clean(s) { return String(s || "").replace(/\*\*/g, "").replace(/^\s*[*#]\s+/, "").trim(); }
  function imageSlots(nPara, nImg) {
    // ảnh 1 sau đoạn 1; các ảnh sau rải sau đoạn 2, 3… (không sau đoạn cuối)
    const slots = [];
    for (let i = 0; i < nImg; i++) slots.push(i === 0 ? 0 : Math.min(i, Math.max(0, nPara - 2)));
    return slots;
  }
  function show(r, imgs, author) {
    const paras = (r.paragraphs || []).map((p) => String(p).trim()).filter(Boolean);
    let order = (r.image_order || []).filter((i) => Number.isInteger(i) && i >= 0 && i < imgs.length);
    order = [...new Set(order)];
    if (!order.length && imgs.length) order = imgs.map((_, i) => i).slice(0, 4);
    order = order.slice(0, 4);
    const caps = r.captions || [];
    state.result = { ...r, image_order: order };
    state.usedImages = order.map((i, k) => ({ ...imgs[i], caption: clean(caps[k] || "") }));

    const art = $("#article"); art.classList.remove("empty");
    const slots = imageSlots(paras.length, state.usedImages.length);
    let html = `<h3 class="title" contenteditable="true" data-role="title">${esc(upTitle(clean(r.title)))}</h3>`;
    paras.forEach((p, pi) => {
      if (p.startsWith("##")) html += `<p class="body sub" contenteditable="true" data-role="sub" style="text-indent:0;font-weight:700">${esc(clean(p.replace(/^#+/, "")))}</p>`;
      else html += `<p class="body" contenteditable="true" data-role="p">${esc(clean(p))}</p>`;
      state.usedImages.forEach((im, k) => {
        if (slots[k] === pi) html += `<figure data-k="${k}"><img src="${im.dataUrl}"><figcaption contenteditable="true">${esc(im.caption)}</figcaption></figure>`;
      });
    });
    html += `<p class="author" contenteditable="true" data-role="author">Tác giả bài viết: ${esc(author)}</p>`;
    art.innerHTML = html;

    const notes = (r.notes || []).filter((x) => String(x).trim());
    $("#notes").innerHTML = notes.length ? `<div class="box"><b>Cần đồng chí kiểm tra:</b><ul>${notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul></div>` : "";
    const cor = (r.corrections || []).filter((c) => c && (c.goc || c.sua));
    $("#corrections").innerHTML = cor.length ? `<div class="box"><b>Những chỗ đã sửa</b><table><tr><th>Gốc</th><th>Sửa thành</th><th>Lý do</th></tr>${cor.map((c) => `<tr><td>${esc(c.goc)}</td><td>${esc(c.sua)}</td><td>${esc(c.lydo)}</td></tr>`).join("")}</table></div>` : "";
    $("#btnCopy").disabled = $("#btnWord").disabled = false;
    $("#reviseBox").hidden = false;
    art.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function collect() {
    const art = $("#article");
    const title = upTitle(art.querySelector('[data-role="title"]')?.innerText.trim() || "");
    const blocks = [], paragraphs = [], captions = [];
    for (const el of art.children) {
      const role = el.dataset.role;
      if (role === "p" || role === "sub") {
        const t = el.innerText.trim(); if (!t) continue;
        blocks.push({ type: role === "sub" ? "h" : "p", text: t });
        paragraphs.push(role === "sub" ? "## " + t : t);
      } else if (el.tagName === "FIGURE") {
        const k = +el.dataset.k, cap = el.querySelector("figcaption").innerText.trim();
        captions.push(cap);
        blocks.push({ type: "img", img: state.usedImages[k], caption: cap });
      }
    }
    const author = art.querySelector('[data-role="author"]')?.innerText.trim() || "";
    return { title, blocks, paragraphs, captions, author };
  }

  /* ---------- Sao chép ---------- */
  $("#btnCopy").onclick = async () => {
    const c = collect();
    const txt = [c.title, ...c.blocks.filter((b) => b.type !== "img").map((b) => b.text), c.author].join("\n\n");
    try { await navigator.clipboard.writeText(txt); status("Đã sao chép toàn văn bài."); }
    catch { status("Trình duyệt không cho sao chép tự động – bôi đen bài và Ctrl+C.", "err"); }
  };

  /* ---------- Xuất Word ---------- */
  $("#btnWord").onclick = async () => {
    try {
      const c = collect();
      const { Document, Packer, Paragraph, TextRun, ImageRun, AlignmentType } = docx;
      const F = "Times New Roman";
      const run = (text, o = {}) => new TextRun({ text, font: F, size: o.size || 28, bold: o.bold, italics: o.italic });
      const children = [];
      children.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 240, line: 288 }, children: [run(c.title, { bold: true })] }));
      for (const b of c.blocks) {
        if (b.type === "p") {
          children.push(new Paragraph({ alignment: AlignmentType.JUSTIFIED, indent: { firstLine: 720 }, spacing: { after: 120, line: 288 }, children: [run(b.text)] }));
        } else if (b.type === "h") {
          children.push(new Paragraph({ alignment: AlignmentType.JUSTIFIED, spacing: { before: 60, after: 120, line: 288 }, children: [run(b.text, { bold: true })] }));
        } else if (b.type === "img" && b.img) {
          const bytes = Uint8Array.from(atob(b.img.b64), (ch) => ch.charCodeAt(0));
          // rộng 15 cm (≈567 px ở 96 dpi); ảnh dọc giới hạn cao 11 cm để còn nằm ở trang 1
          let w = 567, h = Math.round(567 * b.img.h / b.img.w);
          if (h > 416) { h = 416; w = Math.round(416 * b.img.w / b.img.h); }
          children.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 60, after: 60 }, keepNext: true, children: [new ImageRun({ type: "jpg", data: bytes, transformation: { width: w, height: h } })] }));
          if (b.caption) children.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 160 }, children: [run(b.caption, { italic: true, size: 26 })] }));
        }
      }
      children.push(new Paragraph({ alignment: AlignmentType.RIGHT, spacing: { before: 120 }, children: [run(c.author, { italic: true, bold: true })] }));
      const doc = new Document({
        styles: { default: { document: { run: { font: F, size: 28 } } } },
        sections: [{ properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1134, bottom: 1134, left: 1701, right: 1134 } } }, children }],
      });
      const blob = await Packer.toBlob(doc);
      const name = (c.title || "Tin bai").replace(/[\\/:*?"<>|]/g, "").replace(/\s+/g, " ").slice(0, 90).trim() + ".docx";
      const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      status("Đã tải file Word: " + name);
    } catch (err) { status("Không tạo được file Word: " + err.message, "err"); }
  };

  initSelect();
  if (!LS.get("tb_key", "")) status("Lần đầu dùng: bấm ⚙ Cài đặt AI để nhập khóa Gemini (miễn phí).");
})();
