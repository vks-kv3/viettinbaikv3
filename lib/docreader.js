/* Đọc file Word đời cũ (.doc, Word 97–2003) ngay trên trình duyệt.
   Lấy chữ từ bảng mảnh (piece table) và tìm ảnh JPEG/PNG nhúng trong file. */
(function () {
  "use strict";

  function readCFB(buf) {
    const dv = new DataView(buf), u8 = new Uint8Array(buf);
    const sig = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
    for (let i = 0; i < 8; i++) if (u8[i] !== sig[i]) throw new Error("Không phải file Word .doc hợp lệ.");
    const ss = 1 << dv.getUint16(0x1e, true), mss = 1 << dv.getUint16(0x20, true);
    const nFat = dv.getUint32(0x2c, true), dirStart = dv.getUint32(0x30, true);
    const cutoff = dv.getUint32(0x38, true), mfStart = dv.getUint32(0x3c, true);
    let difStart = dv.getUint32(0x44, true);
    const off = (s) => (s + 1) * ss;
    const fatSecs = [];
    for (let i = 0; i < 109 && fatSecs.length < nFat; i++) fatSecs.push(dv.getUint32(0x4c + i * 4, true));
    let guard = 0;
    while (fatSecs.length < nFat && difStart < 0xfffffffa && guard++ < 10000) {
      const o = off(difStart), per = ss / 4 - 1;
      for (let i = 0; i < per && fatSecs.length < nFat; i++) fatSecs.push(dv.getUint32(o + i * 4, true));
      difStart = dv.getUint32(o + per * 4, true);
    }
    const fat = [];
    for (const s of fatSecs) { const o = off(s); for (let i = 0; i < ss / 4; i++) fat.push(o + i * 4 + 4 <= u8.length ? dv.getUint32(o + i * 4, true) : 0xfffffffe); }
    const chain = (start, table) => { const r = []; let s = start, g = 0; while (s < 0xfffffffa && g++ < 1e6) { r.push(s); s = table[s]; } return r; };
    const readBig = (start, size) => {
      const out = new Uint8Array(size); let p = 0;
      for (const s of chain(start, fat)) { const o = off(s); const n = Math.min(ss, size - p); if (n <= 0) break; out.set(u8.subarray(o, o + n), p); p += n; }
      return out;
    };
    // thư mục
    const dirSecs = chain(dirStart, fat), entries = [];
    for (const s of dirSecs) for (let i = 0; i < ss / 128; i++) {
      const o = off(s) + i * 128; if (o + 128 > u8.length) break;
      const nl = dv.getUint16(o + 0x40, true); let name = "";
      for (let k = 0; k < Math.max(0, nl / 2 - 1); k++) name += String.fromCharCode(dv.getUint16(o + k * 2, true));
      entries.push({ name, type: u8[o + 0x42], start: dv.getUint32(o + 0x74, true), size: dv.getUint32(o + 0x78, true) });
    }
    const root = entries[0];
    const mini = root && root.size ? readBig(root.start, root.size) : new Uint8Array(0);
    const minifat = [];
    if (mfStart < 0xfffffffa) for (const s of chain(mfStart, fat)) { const o = off(s); for (let i = 0; i < ss / 4; i++) minifat.push(dv.getUint32(o + i * 4, true)); }
    const readMini = (start, size) => {
      const out = new Uint8Array(size); let p = 0;
      for (const s of chain(start, minifat)) { const o = s * mss; const n = Math.min(mss, size - p); if (n <= 0) break; out.set(mini.subarray(o, o + n), p); p += n; }
      return out;
    };
    return {
      get(name) {
        const e = entries.find((x) => x.type === 2 && x.name === name);
        if (!e) return null;
        return e.size < cutoff ? readMini(e.start, e.size) : readBig(e.start, e.size);
      },
    };
  }

  function extractText(cfb) {
    const wd = cfb.get("WordDocument");
    if (!wd) throw new Error("File .doc không có nội dung Word.");
    const dv = new DataView(wd.buffer, wd.byteOffset, wd.byteLength);
    if (dv.getUint16(0, true) !== 0xa5ec) throw new Error("Định dạng .doc này chưa đọc được. Mở bằng Word → Lưu thành .docx.");
    const flags = dv.getUint16(0x0a, true);
    if (flags & 0x0100) throw new Error("File .doc đang đặt mật khẩu, không đọc được.");
    const table = cfb.get(flags & 0x0200 ? "1Table" : "0Table");
    if (!table) throw new Error("File .doc thiếu bảng dữ liệu.");
    const csw = dv.getUint16(32, true);
    const lwStart = 34 + csw * 2 + 2;
    const cslw = dv.getUint16(34 + csw * 2, true);
    const ccpText = dv.getInt32(lwStart + 3 * 4, true);
    const fcStart = lwStart + cslw * 4 + 2;
    const fcClx = dv.getUint32(fcStart + 33 * 8, true), lcbClx = dv.getUint32(fcStart + 33 * 8 + 4, true);
    const tv = new DataView(table.buffer, table.byteOffset, table.byteLength);
    let p = fcClx;
    const end = fcClx + lcbClx;
    while (p < end && table[p] === 1) p += 3 + tv.getUint16(p + 1, true);
    if (table[p] !== 2) throw new Error("Không đọc được cấu trúc chữ trong file .doc.");
    const lcb = tv.getUint32(p + 1, true); p += 5;
    const n = (lcb - 4) / 12;
    const cps = [], pcds = [];
    for (let i = 0; i <= n; i++) cps.push(tv.getUint32(p + i * 4, true));
    for (let i = 0; i < n; i++) pcds.push(tv.getUint32(p + (n + 1) * 4 + i * 8 + 2, true));
    const dec1252 = new TextDecoder("windows-1252"), dec16 = new TextDecoder("utf-16le");
    let txt = "";
    for (let i = 0; i < n; i++) {
      let a = cps[i], b = Math.min(cps[i + 1], ccpText > 0 ? ccpText : cps[i + 1]);
      if (b <= a) continue;
      const fc = pcds[i];
      if (fc & 0x40000000) {
        const o = (fc & 0x3fffffff) / 2;
        txt += dec1252.decode(wd.subarray(o, o + (b - a)));
      } else {
        txt += dec16.decode(wd.subarray(fc, fc + (b - a) * 2));
      }
    }
    // bỏ mã trường (giữ kết quả), ký tự điều khiển
    let out = "", depth = [];
    for (const ch of txt) {
      const c = ch.charCodeAt(0);
      if (c === 0x13) { depth.push(true); continue; }          // bắt đầu trường: đang ở phần mã lệnh
      if (c === 0x14) { if (depth.length) depth[depth.length - 1] = false; continue; } // phần kết quả
      if (c === 0x15) { depth.pop(); continue; }
      if (depth.some((x) => x)) continue;
      if (c === 0x0d || c === 0x07) out += "\n";
      else if (c === 0x0b) out += "\n";
      else if (c === 0x09) out += "\t";
      else if (c === 0x0c) out += "\n";
      else if (c < 0x20 || c === 0xfffd) continue;
      else out += ch;
    }
    return out.split("\n").map((s) => s.replace(/\s+$/, "")).filter((s) => s.trim())
      .map((s) => s.trim()).join("\n\n");
  }

  function extractImages(cfb) {
    const blobs = [];
    for (const name of ["Data", "WordDocument"]) {
      const d = cfb.get(name); if (!d) continue;
      let i = 0;
      while (i < d.length - 8) {
        if (d[i] === 0xff && d[i + 1] === 0xd8 && d[i + 2] === 0xff) {
          let j = i + 2, ok = false;
          // đi theo các đoạn (segment) JPEG cho tới SOS rồi tìm FFD9
          while (j < d.length - 4) {
            if (d[j] !== 0xff) break;
            const m = d[j + 1];
            if (m === 0xd9) { j += 2; ok = true; break; }
            if (m === 0xda) { j += 2; while (j < d.length - 1 && !(d[j] === 0xff && d[j + 1] === 0xd9)) j++; j += 2; ok = true; break; }
            if (m >= 0xd0 && m <= 0xd7 || m === 0x01) { j += 2; continue; }
            j += 2 + ((d[j + 2] << 8) | d[j + 3]);
          }
          if (ok && j - i > 4000) { blobs.push(new Blob([d.slice(i, j)], { type: "image/jpeg" })); i = j; continue; }
        } else if (d[i] === 0x89 && d[i + 1] === 0x50 && d[i + 2] === 0x4e && d[i + 3] === 0x47) {
          let j = i + 8;
          while (j < d.length - 12) {
            const len = (d[j] << 24 | d[j + 1] << 16 | d[j + 2] << 8 | d[j + 3]) >>> 0;
            const type = String.fromCharCode(d[j + 4], d[j + 5], d[j + 6], d[j + 7]);
            j += 12 + len;
            if (type === "IEND") break;
          }
          if (j - i > 4000) { blobs.push(new Blob([d.slice(i, j)], { type: "image/png" })); i = j; continue; }
        }
        i++;
      }
      if (blobs.length) break;
    }
    return blobs;
  }

  window.DocReader = {
    async read(file) {
      const buf = await file.arrayBuffer();
      const cfb = readCFB(buf);
      return { text: extractText(cfb), imageBlobs: extractImages(cfb) };
    },
  };
})();
