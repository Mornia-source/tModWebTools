// 图片不透明度调整：统一 / 线性渐变 / 径向渐变，可限定选区，批量导出 PNG。全程在浏览器本地处理。
(function () {
  "use strict";

  const el = (id) => document.getElementById(id);
  const refs = {
    drop: el("ioDrop"), file: el("ioFile"), pick: el("ioPick"), clear: el("ioClear"), fileText: el("ioFileText"), list: el("ioList"),
    mode: el("ioMode"),
    uniformRow: el("ioUniformRow"), op: el("ioOp"), opNum: el("ioOpNum"),
    fromRow: el("ioFromRow"), from: el("ioFrom"), fromNum: el("ioFromNum"),
    toRow: el("ioToRow"), to: el("ioTo"), toNum: el("ioToNum"),
    dirRow: el("ioDirRow"), dir: el("ioDir"),
    radiusRow: el("ioRadiusRow"), radius: el("ioRadius"), radiusNum: el("ioRadiusNum"),
    gradHint: el("ioGradHint"),
    regionInfo: el("ioRegionInfo"), regionClear: el("ioRegionClear"),
    bg: el("ioBg"), compare: el("ioCompare"),
    host: el("ioStageHost"), empty: el("ioEmpty"), stage: el("ioStage"), canvas: el("ioCanvas"), sel: el("ioSel"),
    download: el("ioDownload"), zip: el("ioDownloadZip"), zipText: el("ioZipText"), copy: el("ioCopy"),
    status: el("ioStatus")
  };

  const state = {
    items: [],      // { name, w, h, src(canvas) }
    cur: -1,
    region: null,   // 归一化选区 { x, y, w, h }，0~1
    showOrig: false,
    result: null,   // 当前图的处理结果 canvas
    drag: null,
    raf: 0,
    timer: 0
  };

  function fmt(s, vars) {
    return vars ? String(s).replace(/\{(\w+)\}/g, (_, n) => (vars[n] != null ? vars[n] : "")) : s;
  }
  function tr(k, fallback, vars) {
    const v = window.twtT ? window.twtT(k, vars) : k;
    return v === k ? fmt(fallback, vars) : v;
  }
  function setStatus(msg) {
    refs.status.textContent = msg || "";
  }
  function mk(w, h) {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    return c;
  }
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const cur = () => state.items[state.cur] || null;

  // ---------- 参数 ----------
  function numOf(input, lo, hi, def) {
    const v = parseFloat(input.value);
    return clamp(Number.isFinite(v) ? v : def, lo, hi);
  }

  function params() {
    return {
      mode: refs.mode.value,
      op: numOf(refs.opNum, 0, 100, 50),
      from: numOf(refs.fromNum, 0, 100, 100),
      to: numOf(refs.toNum, 0, 100, 0),
      dir: refs.dir.value,
      radius: numOf(refs.radiusNum, 5, 150, 100)
    };
  }

  // ---------- 核心：按参数改写 alpha ----------
  function regionRect(item, region) {
    if (!region) return { x0: 0, y0: 0, x1: item.w, y1: item.h };
    const x0 = clamp(Math.round(region.x * item.w), 0, item.w - 1);
    const y0 = clamp(Math.round(region.y * item.h), 0, item.h - 1);
    const x1 = clamp(Math.round((region.x + region.w) * item.w), x0 + 1, item.w);
    const y1 = clamp(Math.round((region.y + region.h) * item.h), y0 + 1, item.h);
    return { x0, y0, x1, y1 };
  }

  function process(item, p, region) {
    const { w, h } = item;
    const out = mk(w, h);
    const ctx = out.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(item.src, 0, 0);
    const img = ctx.getImageData(0, 0, w, h);
    const d = img.data;
    const { x0, y0, x1, y1 } = regionRect(item, region);
    const rw = x1 - x0;
    const rh = y1 - y0;

    if (p.mode === "uniform") {
      const f = p.op / 100;
      if (f !== 1) {
        for (let y = y0; y < y1; y++) {
          let i = (y * w + x0) * 4 + 3;
          for (let x = x0; x < x1; x++, i += 4) d[i] = Math.round(d[i] * f);
        }
      }
    } else if (p.mode === "linear") {
      const horizontal = p.dir === "lr" || p.dir === "rl";
      const reverse = p.dir === "rl" || p.dir === "bt";
      const n = horizontal ? rw : rh;
      const table = new Float32Array(n);
      for (let k = 0; k < n; k++) {
        let t = (k + 0.5) / n;
        if (reverse) t = 1 - t;
        table[k] = (p.from + (p.to - p.from) * t) / 100;
      }
      for (let y = y0; y < y1; y++) {
        let i = (y * w + x0) * 4 + 3;
        for (let x = x0; x < x1; x++, i += 4) {
          d[i] = Math.round(d[i] * table[horizontal ? x - x0 : y - y0]);
        }
      }
    } else {
      const cx = x0 + rw / 2;
      const cy = y0 + rh / 2;
      const R = Math.max(0.5, Math.hypot(rw / 2, rh / 2) * (p.radius / 100));
      const reverse = p.dir === "out2in";
      const dx2 = new Float32Array(rw);
      for (let k = 0; k < rw; k++) dx2[k] = (x0 + k + 0.5 - cx) ** 2;
      for (let y = y0; y < y1; y++) {
        const dy2 = (y + 0.5 - cy) ** 2;
        let i = (y * w + x0) * 4 + 3;
        for (let k = 0; k < rw; k++, i += 4) {
          let t = Math.min(1, Math.sqrt(dx2[k] + dy2) / R);
          if (reverse) t = 1 - t;
          d[i] = Math.round(d[i] * ((p.from + (p.to - p.from) * t) / 100));
        }
      }
    }
    ctx.putImageData(img, 0, 0);
    return out;
  }

  // ---------- 预览 ----------
  function layoutStage(item) {
    const m = Math.max(item.w, item.h);
    const zoom = m < 320 ? Math.max(1, Math.floor(320 / m)) : 1; // 小图（像素画）整数倍放大
    refs.canvas.style.width = item.w * zoom + "px";
    refs.canvas.style.imageRendering = zoom > 1 ? "pixelated" : "auto";
  }

  function updateSel() {
    const r = state.region;
    refs.sel.hidden = !r;
    if (r) {
      refs.sel.style.left = r.x * 100 + "%";
      refs.sel.style.top = r.y * 100 + "%";
      refs.sel.style.width = r.w * 100 + "%";
      refs.sel.style.height = r.h * 100 + "%";
    }
    const it = cur();
    if (r && it) {
      const rc = regionRect(it, r);
      refs.regionInfo.textContent = tr("io.regionInfo", "选区：x {x}，y {y}，{w}×{h}", {
        x: rc.x0, y: rc.y0, w: rc.x1 - rc.x0, h: rc.y1 - rc.y0
      });
    } else {
      refs.regionInfo.textContent = tr("io.regionNone", "未选区（调整整张图）");
    }
    refs.regionClear.disabled = !r;
  }

  function refreshButtons() {
    const has = state.items.length > 0;
    refs.download.disabled = !has;
    refs.copy.disabled = !has;
    refs.compare.disabled = !has;
    refs.zip.disabled = state.items.length < 2;
    refs.zipText.textContent = state.items.length > 1
      ? tr("io.downloadZipN", "批量下载 ZIP（{n} 张）", { n: state.items.length })
      : tr("io.downloadZip", "批量下载 ZIP");
    refs.fileText.textContent = has
      ? tr("io.filesN", "已选择 {n} 张图片", { n: state.items.length })
      : tr("io.none", "未选择文件");
  }

  function drawPreview() {
    state.raf = 0;
    clearTimeout(state.timer);
    const it = cur();
    refs.stage.hidden = !it;
    refs.empty.hidden = !!it;
    if (!it) {
      state.result = null;
      return;
    }
    const out = process(it, params(), state.region);
    state.result = out;
    if (refs.canvas.width !== it.w || refs.canvas.height !== it.h) {
      refs.canvas.width = it.w;
      refs.canvas.height = it.h;
    }
    layoutStage(it);
    const ctx = refs.canvas.getContext("2d");
    ctx.clearRect(0, 0, it.w, it.h);
    ctx.drawImage(state.showOrig ? it.src : out, 0, 0);
    updateSel();
  }

  // 合并同一帧内的多次刷新；rAF 在后台/不可见标签页会暂停，因此再加一个定时器兜底，先到先执行
  function schedule() {
    if (state.raf) return;
    const run = () => {
      if (!state.raf) return;
      cancelAnimationFrame(state.raf);
      clearTimeout(state.timer);
      drawPreview();
    };
    state.raf = requestAnimationFrame(run);
    state.timer = setTimeout(run, 50);
  }

  // ---------- 文件列表 ----------
  function renderList() {
    refs.list.hidden = state.items.length === 0;
    refs.list.innerHTML = "";
    state.items.forEach((it, i) => {
      const li = document.createElement("li");
      li.dataset.i = String(i);
      if (i === state.cur) li.classList.add("active");
      const name = document.createElement("span");
      name.className = "ioName";
      name.textContent = it.name;
      name.title = it.name;
      const dim = document.createElement("span");
      dim.className = "ioDim";
      dim.textContent = `${it.w}×${it.h}`;
      const del = document.createElement("button");
      del.type = "button";
      del.className = "ioDel";
      del.dataset.del = String(i);
      del.innerHTML = '<i class="fas fa-times" aria-hidden="true"></i>';
      li.append(name, dim, del);
      refs.list.appendChild(li);
    });
  }

  refs.list.addEventListener("click", (e) => {
    const del = e.target.closest("[data-del]");
    if (del) {
      removeItem(parseInt(del.dataset.del, 10));
      return;
    }
    const li = e.target.closest("li");
    if (li) select(parseInt(li.dataset.i, 10));
  });

  function select(i) {
    state.cur = i;
    renderList();
    schedule();
    const it = cur();
    if (it) setStatus(tr("io.done", "当前：{name}（{w}×{h}）", { name: it.name, w: it.w, h: it.h }));
  }

  function removeItem(i) {
    state.items.splice(i, 1);
    if (!state.items.length) state.cur = -1;
    else state.cur = clamp(state.cur > i ? state.cur - 1 : state.cur, 0, state.items.length - 1);
    renderList();
    refreshButtons();
    if (!state.items.length) state.region = null;
    schedule();
  }

  refs.clear.addEventListener("click", () => {
    state.items = [];
    state.cur = -1;
    state.region = null;
    setStatus("");
    renderList();
    refreshButtons();
    schedule();
  });

  // ---------- 读取图片（选择 / 拖放 / 粘贴） ----------
  async function addFiles(files) {
    const list = Array.from(files || []).filter((f) => /^image\//.test(f.type) || /\.(png|jpe?g|webp|gif|bmp)$/i.test(f.name));
    if (!list.length) return;
    let first = -1;
    for (const f of list) {
      try {
        const bmp = await createImageBitmap(f);
        const src = mk(bmp.width, bmp.height);
        src.getContext("2d").drawImage(bmp, 0, 0);
        if (bmp.close) bmp.close();
        state.items.push({ name: f.name || "image.png", w: src.width, h: src.height, src });
        if (first < 0) first = state.items.length - 1;
      } catch (_) {
        setStatus(tr("io.loadFail", "无法读取图片：{name}", { name: f.name }));
      }
    }
    refreshButtons();
    if (first >= 0) select(first);
    else renderList();
  }

  refs.pick.addEventListener("click", () => refs.file.click());
  refs.file.addEventListener("change", () => {
    const files = Array.from(refs.file.files || []);
    refs.file.value = "";
    addFiles(files);
  });

  document.addEventListener("paste", (e) => {
    const items = (e.clipboardData && e.clipboardData.items) || [];
    const files = [];
    for (const it of items) {
      if (it.kind === "file" && /^image\//.test(it.type)) {
        const f = it.getAsFile();
        if (f) files.push(f);
      }
    }
    if (files.length) {
      e.preventDefault();
      addFiles(files);
    }
  });

  // ---------- 选项联动 ----------
  function pair(range, num, lo, hi) {
    range.addEventListener("input", () => {
      num.value = range.value;
      schedule();
    });
    num.addEventListener("input", () => {
      const v = parseFloat(num.value);
      if (Number.isFinite(v)) range.value = String(clamp(v, lo, hi));
      schedule();
    });
    num.addEventListener("change", () => {
      num.value = String(clamp(parseFloat(num.value) || 0, lo, hi));
      range.value = num.value;
      schedule();
    });
  }
  pair(refs.op, refs.opNum, 0, 100);
  pair(refs.from, refs.fromNum, 0, 100);
  pair(refs.to, refs.toNum, 0, 100);
  pair(refs.radius, refs.radiusNum, 5, 150);

  const DIRS = {
    linear: [["lr", "io.dirLR", "从左到右"], ["rl", "io.dirRL", "从右到左"], ["tb", "io.dirTB", "从上到下"], ["bt", "io.dirBT", "从下到上"]],
    radial: [["in2out", "io.dirIn2Out", "由内向外"], ["out2in", "io.dirOut2In", "由外向内"]]
  };

  function syncMode() {
    const m = refs.mode.value;
    const grad = m !== "uniform";
    refs.uniformRow.hidden = grad;
    refs.fromRow.hidden = !grad;
    refs.toRow.hidden = !grad;
    refs.dirRow.hidden = !grad;
    refs.gradHint.hidden = !grad;
    refs.radiusRow.hidden = m !== "radial";
    if (grad) {
      const prev = refs.dir.value;
      refs.dir.innerHTML = "";
      DIRS[m].forEach(([v, key, fb]) => {
        const o = document.createElement("option");
        o.value = v;
        o.setAttribute("data-i18n", key);
        o.textContent = tr(key, fb);
        refs.dir.appendChild(o);
      });
      if (DIRS[m].some(([v]) => v === prev)) refs.dir.value = prev;
    }
    schedule();
  }
  refs.mode.addEventListener("change", syncMode);
  refs.dir.addEventListener("change", schedule);

  refs.bg.addEventListener("change", () => {
    refs.stage.dataset.bg = refs.bg.value;
  });

  // 按住查看原图
  function holdOrig(on) {
    if (state.showOrig === on) return;
    state.showOrig = on;
    schedule();
  }
  refs.compare.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    holdOrig(true);
  });
  ["pointerup", "pointerleave", "pointercancel", "blur"].forEach((ev) => refs.compare.addEventListener(ev, () => holdOrig(false)));
  refs.compare.addEventListener("keydown", (e) => {
    if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      holdOrig(true);
    }
  });
  refs.compare.addEventListener("keyup", () => holdOrig(false));

  // ---------- 选区：在预览上拖拽 ----------
  function point(e) {
    const r = refs.canvas.getBoundingClientRect();
    return {
      x: clamp((e.clientX - r.left) / r.width, 0, 1),
      y: clamp((e.clientY - r.top) / r.height, 0, 1)
    };
  }

  refs.stage.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || !cur()) return;
    e.preventDefault();
    const p = point(e);
    state.drag = { x: p.x, y: p.y, moved: false };
    refs.stage.setPointerCapture(e.pointerId);
  });
  refs.stage.addEventListener("pointermove", (e) => {
    const d = state.drag;
    if (!d) return;
    const p = point(e);
    const it = cur();
    if (!d.moved && Math.abs(p.x - d.x) * it.w < 1 && Math.abs(p.y - d.y) * it.h < 1) return;
    d.moved = true;
    state.region = {
      x: Math.min(d.x, p.x),
      y: Math.min(d.y, p.y),
      w: Math.abs(p.x - d.x),
      h: Math.abs(p.y - d.y)
    };
    updateSel();
    schedule();
  });
  const endDrag = () => {
    const d = state.drag;
    state.drag = null;
    if (d && !d.moved && state.region) {
      state.region = null; // 单击清除选区
      updateSel();
      schedule();
    }
  };
  refs.stage.addEventListener("pointerup", endDrag);
  refs.stage.addEventListener("pointercancel", () => {
    state.drag = null;
  });
  refs.regionClear.addEventListener("click", () => {
    state.region = null;
    updateSel();
    schedule();
  });

  // ---------- 导出 ----------
  function toBlob(c) {
    return new Promise((resolve) => c.toBlob(resolve, "image/png"));
  }

  function outName(item, p) {
    const base = item.name.replace(/\.[^.]+$/, "") || "image";
    const suffix = p.mode === "uniform" ? `_opacity${Math.round(p.op)}` : p.mode === "linear" ? "_gradient" : "_radial";
    return base + suffix + ".png";
  }

  function save(blob, name) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  refs.download.addEventListener("click", async () => {
    const it = cur();
    if (!it) return setStatus(tr("io.needImg", "请先选择图片。"));
    const blob = await toBlob(process(it, params(), state.region));
    if (blob) save(blob, outName(it, params()));
  });

  refs.copy.addEventListener("click", async () => {
    const it = cur();
    if (!it) return setStatus(tr("io.needImg", "请先选择图片。"));
    try {
      const blob = await toBlob(process(it, params(), state.region));
      // 权限弹窗被忽略时 write() 可能一直不返回，加 4 秒超时给出提示
      await Promise.race([
        navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]),
        new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 4000))
      ]);
      setStatus(tr("io.copied", "已复制到剪贴板。"));
    } catch (_) {
      setStatus(tr("io.copyFail", "复制失败：浏览器不支持或未授权，请改用下载。"));
    }
  });

  refs.zip.addEventListener("click", async () => {
    if (typeof window.JSZip === "undefined") return setStatus(tr("io.noJszip", "ZIP 组件未加载，请改为逐张下载。"));
    const p = params();
    const zip = new JSZip();
    const used = new Set();
    refs.zip.disabled = true;
    try {
      for (let i = 0; i < state.items.length; i++) {
        setStatus(tr("io.zipProgress", "正在处理 {i}/{n} …", { i: i + 1, n: state.items.length }));
        await new Promise((r) => setTimeout(r, 0)); // 让出一帧，状态文字能刷新
        const it = state.items[i];
        let name = outName(it, p);
        for (let k = 2; used.has(name); k++) name = outName(it, p).replace(/\.png$/, `(${k}).png`);
        used.add(name);
        zip.file(name, await toBlob(process(it, p, state.region)));
      }
      save(await zip.generateAsync({ type: "blob" }), "opacity_export.zip");
      setStatus(tr("io.zipDone", "已打包 {n} 张图片。", { n: state.items.length }));
    } finally {
      refreshButtons();
    }
  });

  window.addEventListener("twt:i18n-applied", () => {
    syncMode();
    refreshButtons();
    updateSel();
  });

  syncMode();
  refreshButtons();
  updateSel();
})();
