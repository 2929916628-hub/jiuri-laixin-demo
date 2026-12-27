/* 旧日来信 · 定制（纪念册）
   完整可跑通版：
   - 书架多本相册管理（IndexedDB 持久化 + 图片自动压缩 + 标题标签 + 管理删除 + 翻页）
   - 两条主路：从已有空间导入（真正读取该空间上传的照片，含 blob 转存防刷新丢失）/ 创建空白相册（选模板 + 传照片 + 单独移除）
   - 三套差异化模板风格（旅行手账 / 乡野胶片 / 花园手记）真实落到封面、背景、纸张与排版
   - 全流程编辑：封面设置 / 背景设置（含恢复木纹）/ 通用 16 色浮层调色板 / 跨页总览 / 单页放大编辑（贴纸可拖动、缩放、删除）/ 素材（真实搜索 + 动态最近 + 边框尺寸适配）/ 图片处理（完整白底面板 + 全部已选图片 + 调色板 + 描边 + 可点击的一键抠图）/ 文字编辑
   - 四项完整导出：高分跨页拼图 JPG / 单页图片 JPG / 实时翻页动画预览与视频录制下载 / 整本打印导出 PDF（带弹窗拦截自动降级） */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const screenEl = $("screen"), stageEl = $("stage"), toastEl = $("toast"), picker = $("picker");
  const DEBUG = /[?&]debug\b/.test(location.search);
  if (DEBUG) screenEl.classList.add("debug");
  const STORE_KEY = "album_v4";
  const IMG = (name) => `assets/screens/${name}.webp`;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const lerp = (a, b, t) => a + (b - a) * t;
  const INK = "#1B0D00", MUS = "#C89A3E", SAGE = "#8FA37E", TER = "#B5654A";
  const STATUS_H = 54;

  /* ================= IndexedDB 持久化（解决照片 base64 撑爆 localStorage 5MB 配额的问题） ================= */

  const AlbumDB = (() => {
    const DB_NAME = "jrlx-custom-albums-v1", STORE = "kv";
    let p = null;
    function open() {
      if (p) return p;
      p = new Promise((resolve) => {
        if (typeof indexedDB === "undefined") { resolve(null); return; }
        try {
          const req = indexedDB.open(DB_NAME, 1);
          req.onupgradeneeded = () => {
            if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null);
        } catch (e) { resolve(null); }
      });
      return p;
    }
    return {
      async get(key) {
        const db = await open();
        if (!db) return null;
        return new Promise((resolve) => {
          try {
            const tx = db.transaction(STORE, "readonly");
            const r = tx.objectStore(STORE).get(key);
            r.onsuccess = () => resolve(r.result ?? null);
            r.onerror = () => resolve(null);
          } catch (e) { resolve(null); }
        });
      },
      async set(key, val) {
        const db = await open();
        if (!db) return false;
        return new Promise((resolve) => {
          try {
            const tx = db.transaction(STORE, "readwrite");
            tx.objectStore(STORE).put(val, key);
            tx.oncomplete = () => resolve(true);
            tx.onerror = () => resolve(false);
          } catch (e) { resolve(false); }
        });
      }
    };
  })();

  /* ================= 设计稿与模板配置 ================= */

  const SHEETS = {
    template: { top: 402, color: "#fcfaf8" }, photos: { top: 402, color: "#fcfaf8" },
    cover: { top: 420, color: "#fcfaf8" }, background: { top: 420, color: "#fcfaf8" },
    materials: { top: 461, color: "#ffffff" }, photoEdit: { top: 368, color: "#fcfaf8" },
    textEdit: { top: 471, color: "#ffffff" }, export: { top: 401, color: "#fcfaf8" }
  };
  const isSheet = (stage) => Object.prototype.hasOwnProperty.call(SHEETS, stage);

  const TEMPLATES = ["旅行手账", "乡野胶片", "花园手记"];
  const TEMPLATE_PRESETS = [
    {
      name: "旅行手账",
      coverColor: 4, coverCustom: "", coverPos: 0,
      bg: { kind: "wood", index: -1, custom: "", photo: "" },
      pageBg: "#fffef6",
      text: { font: 3, color: 0, size: 1, align: 0, bold: false, italic: false }
    },
    {
      name: "乡野胶片",
      coverColor: 5, coverCustom: "#a66d5e", coverPos: 1,
      bg: { kind: "card", index: 3, custom: "", photo: "" },
      pageBg: "#f6efe2",
      text: { font: 1, color: 0, size: 1, align: 1, bold: false, italic: false }
    },
    {
      name: "花园手记",
      coverColor: 5, coverCustom: "#8caa8b", coverPos: 0,
      bg: { kind: "card", index: 1, custom: "", photo: "" },
      pageBg: "#f6fbf4",
      text: { font: 1, color: 5, size: 1, align: 1, bold: false, italic: false }
    }
  ];

  const MATERIAL_TABS = ["最近", "热门", "可爱", "边框", "emoji"];
  const MATERIAL_EMPTY = { 0: [7, 8, 9, 10, 11], 1: [11] };
  const TILE_X = [13, 113, 213, 309], TILE_Y = [593, 684, 775];

  // 素材检索目录（让素材搜索真正可用）
  const STICKER_CATALOG = [
    { tab: 1, tile: 1, name: "笑脸", kw: "笑脸 开心 表情 热门" },
    { tab: 1, tile: 2, name: "五角星", kw: "星星 闪亮 收藏 热门" },
    { tab: 1, tile: 3, name: "太阳", kw: "太阳 阳光 天气 晴天 热门" },
    { tab: 1, tile: 4, name: "小方框", kw: "方框 标记 图形 热门" },
    { tab: 1, tile: 5, name: "同心圆", kw: "圆圈 靶心 图形 热门" },
    { tab: 1, tile: 6, name: "小鸟", kw: "小鸟 飞鸟 动物 自由 热门" },
    { tab: 1, tile: 7, name: "雨伞", kw: "雨伞 下雨 天气 热门" },
    { tab: 1, tile: 8, name: "花结", kw: "花结 装饰 线条 热门" },
    { tab: 1, tile: 9, name: "微笑", kw: "微笑 表情 开心 热门" },
    { tab: 1, tile: 10, name: "折页地图", kw: "地图 旅行 手账 导航 热门" },
    { tab: 2, tile: 1, name: "橙色星星", kw: "星星 橙色 可爱" },
    { tab: 2, tile: 2, name: "粉桃泡泡", kw: "桃子 爱心 粉色 可爱" },
    { tab: 2, tile: 3, name: "小黄花", kw: "花 花朵 黄色 可爱 花园" },
    { tab: 2, tile: 4, name: "嫩绿星星", kw: "星星 绿色 可爱" },
    { tab: 2, tile: 5, name: "薰衣草星", kw: "紫色 云朵 星星 可爱" },
    { tab: 2, tile: 6, name: "樱花粉花", kw: "花 樱花 粉色 可爱 花园" },
    { tab: 2, tile: 7, name: "天蓝星星", kw: "星星 蓝色 可爱" },
    { tab: 2, tile: 8, name: "暖棕小叶", kw: "叶子 落叶 棕色 可爱" },
    { tab: 2, tile: 9, name: "青草花朵", kw: "花 绿色 植物 可爱 花园" },
    { tab: 2, tile: 10, name: "草莓粉星", kw: "星星 粉色 可爱" },
    { tab: 2, tile: 11, name: "紫罗兰印", kw: "紫色 印章 可爱" },
    { tab: 3, tile: 1, name: "红虚线框", kw: "边框 虚线 红色 框" },
    { tab: 3, tile: 2, name: "细黑相框", kw: "边框 相框 方形 框" },
    { tab: 3, tile: 3, name: "暖黄横线", kw: "横线 边框 便签 线" },
    { tab: 3, tile: 4, name: "青绿虚框", kw: "边框 虚线 绿色 框" },
    { tab: 3, tile: 5, name: "极简方框", kw: "边框 方形 框" },
    { tab: 3, tile: 6, name: "粉红横线", kw: "横线 边框 粉色 线" },
    { tab: 3, tile: 7, name: "雾蓝虚框", kw: "边框 虚线 蓝色 框" },
    { tab: 3, tile: 8, name: "手账框", kw: "边框 手账 方形 框" },
    { tab: 3, tile: 9, name: "草绿横线", kw: "横线 边框 绿色 线" },
    { tab: 3, tile: 10, name: "粉紫虚框", kw: "边框 虚线 粉色 框" },
    { tab: 3, tile: 11, name: "圆角相框", kw: "边框 相框 框" },
    { tab: 4, tile: 1, name: "惊讶", kw: "emoji 表情 惊讶 黄脸" },
    { tab: 4, tile: 2, name: "淡定", kw: "emoji 表情 淡定 平静" },
    { tab: 4, tile: 3, name: "哇哦", kw: "emoji 表情 惊喜 开心" },
    { tab: 4, tile: 4, name: "疑惑", kw: "emoji 表情 疑惑" },
    { tab: 4, tile: 5, name: "平静", kw: "emoji 表情 平静" },
    { tab: 4, tile: 6, name: "脸红", kw: "emoji 表情 害羞 脸红" },
    { tab: 4, tile: 7, name: "俏皮", kw: "emoji 表情 俏皮 可爱" },
    { tab: 4, tile: 8, name: "微微笑", kw: "emoji 表情 微笑" },
    { tab: 4, tile: 9, name: "小惊奇", kw: "emoji 表情 惊奇" },
    { tab: 4, tile: 10, name: "温柔", kw: "emoji 表情 温柔 害羞" },
    { tab: 4, tile: 11, name: "暖笑", kw: "emoji 表情 开心 笑" }
  ];

  const FONTS = [
    { name: "黑体", css: '"Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif', weight: 600 },
    { name: "宋体", css: '"Songti SC", "STSong", "SimSun", "Noto Serif SC", serif', weight: 400 },
    { name: "像素", css: '"Share Tech Mono", "Courier New", monospace', weight: 400 },
    { name: "宽黑", css: '"LXGW Marker Gothic", "Noto Sans SC", sans-serif', weight: 400 }
  ];
  const TEXT_SIZES = [13, 17, 23];
  const STROKE_PX = [0, 2, 5, 8];
  const COLOR_NAMES = {
    cover: ["白色", "湖蓝", "玫红", "草绿", "金黄", "更多颜色"],
    background: ["雾蓝", "嫩绿", "豆沙粉", "焦糖", "丁香紫", "靛蓝", "更多颜色"]
  };

  const C = {
    paper: "#fafbf8",
    panel: "#fcfaf8",
    inputBox: "#e8e8e8",
    coverSwatches: ["#f6f3ee", "#2f93d6", "#e2456f", "#3fa968", "#eab02e", "#d9632a"],
    bgSwatches: ["#83bad1", "#b7d589", "#e9a09f", "#d9a46d", "#e6b3d4", "#8e9fce", "#787878"],
    bgFill: ["#83b4cf", "#a8c886", "#e8a3a6", "#d9a46d", "#e6b3d4", "#8e9fce", "#787878"],
    bgCards: ["bg_doodle", "bg_grass", "bg_pink", "bg_kraft"],
    palette: ["#57433c", "#795749", "#a66d5e", "#c88870", "#d7a36e", "#e2c87c", "#b8ca86", "#8caa8b", "#6a92a4", "#aabdc4", "#8e86b6", "#c58fa8", "#e4b9c5", "#eee7da", "#c8c0ae", "#535655"],
    peSwatches: ["#ffffff", "#ffd2e6", "#aee0fb", "#c8ecab", "#ffe29a", "#cccccc"],
    strokePalette: ["#362e2a", "#6f5c49", "#b7d8eb", "#f3c7d8", "#c4d7c3", "#ead591"],
    textColors: ["#282421", "#aa6974", "#d78f6e", "#d8b76b", "#7198a6", "#6f9173"],
    dotLight: "#c3c2bb", dotDark: "#22211d"
  };

  // 各屏页面坐标（全部居中对齐 402 宽画布）
  const PAGE = {
    materials: { r: [100, 140, 202, 286] },
    textEdit: { r: [100, 140, 202, 286] },
    photoEdit: { r: [63, 148, 138, 194], r2: [201, 148, 138, 194] },
    preview: { r: [33, 252, 168, 236], r2: [201, 252, 168, 236] },
    exportSpread: { r: [63, 152, 138, 194], r2: [201, 152, 138, 194] }
  };
  const ED_PAGE = { y: 198, w: 335, h: 474, left: 18, right: 49 };
  const LAYOUT = {
    photo: { photo: [0.1, 0.08, 0.8, 0.48], text: [0.08, 0.62, 0.84, 0.17], spots: [[0.22, 0.86], [0.78, 0.86], [0.5, 0.91], [0.16, 0.6], [0.84, 0.6], [0.36, 0.89], [0.64, 0.89]] },
    plain: { text: [0.08, 0.36, 0.84, 0.28], spots: [[0.24, 0.2], [0.76, 0.2], [0.26, 0.8], [0.74, 0.8], [0.5, 0.14], [0.5, 0.86], [0.18, 0.5], [0.82, 0.5]] }
  };

  /* ================= 状态 ================= */

  const S = {
    stage: "home", base: "home",
    albums: [], albumIndex: -1,
    managing: false, shelfPage: 0,
    template: 0, source: "create",
    photos: [],
    space: "", title: "",
    cover: { color: 0, custom: "", pos: 0, photo: "" },
    bg: { kind: "wood", index: -1, custom: "", photo: "" },
    palette: "",
    text: { tab: 0, font: 0, color: 0, size: 1, align: 0, bold: false, italic: false },
    materialTab: 1,
    matSearchOpen: false, matQuery: "",
    recentStickers: [
      { tab: 1, tile: 1 }, { tab: 1, tile: 2 }, { tab: 1, tile: 3 },
      { tab: 2, tile: 3 }, { tab: 2, tile: 6 }, { tab: 4, tile: 1 }
    ],
    selectedSticker: -1,
    pages: [],
    page: 0,
    spread: 1,
    made: false
  };

  const blankPage = () => ({ photo: "", stickers: [], text: "", bgColorIndex: 0, bgColorCustom: "", strokeWidth: 0, strokeColorIndex: 0, cutout: false });
  const spreadsCount = () => Math.max(1, Math.ceil(S.pages.length / 2));
  function curPage() { while (S.pages.length <= S.page) S.pages.push(blankPage()); return S.pages[S.page]; }
  function layoutPages(photos) {
    const pages = photos.map((p) => ({ ...blankPage(), photo: p.url }));
    while (pages.length < 2 || pages.length % 2) pages.push(blankPage());
    return pages;
  }
  const history = { undo: [], redo: [] };

  function dedupePhotos(list) {
    const seen = new Set(), out = [];
    (list || []).forEach((p) => {
      const url = typeof p === "string" ? p : p && p.url;
      if (!url || seen.has(url)) return;
      seen.add(url);
      out.push({ url, name: (typeof p === "object" && p.name) || "相册照片" });
    });
    return out;
  }
  function collectAlbumPhotos(a) {
    const raw = [];
    if (Array.isArray(a.photos)) raw.push(...a.photos);
    if (Array.isArray(a.pages)) a.pages.forEach((p) => { if (p && p.photo) raw.push({ url: p.photo, name: "内页照片" }); });
    if (a.cover && a.cover.photo) raw.push({ url: a.cover.photo, name: "封面照片" });
    return dedupePhotos(raw);
  }
  function albumTitleOf(a) {
    if (a.title) return a.title;
    if (a.space) return a.space.replace(/^给\s*/, "");
    return TEMPLATES[a.template || 0] || "纪念册";
  }

  function albumSnapshot() {
    const tplName = TEMPLATES[S.template] || TEMPLATES[0];
    const title = S.title || (S.space ? S.space.replace(/^给\s*/, "") : tplName);
    return {
      title,
      cover: { ...S.cover },
      bg: { ...S.bg, photo: S.bg.kind === "photo" ? S.bg.photo : "" },
      pages: JSON.parse(JSON.stringify(S.pages)),
      photos: dedupePhotos(S.photos.concat(S.pages.filter((p) => p.photo).map((p) => ({ url: p.photo, name: "内页照片" })))),
      template: S.template,
      space: S.space,
      text: { ...S.text }
    };
  }
  function commitAlbum() {
    if (!S.made) return;
    const snap = albumSnapshot();
    if (S.albumIndex < 0 || S.albumIndex >= S.albums.length) { S.albums.push(snap); S.albumIndex = S.albums.length - 1; }
    else S.albums[S.albumIndex] = snap;
  }
  function normalizeAlbum(a) {
    return {
      title: a.title || "",
      cover: { color: 0, custom: "", pos: 0, photo: "", ...(a.cover || {}) },
      bg: { kind: "wood", index: -1, custom: "", photo: "", ...(a.bg || {}) },
      pages: Array.isArray(a.pages) ? a.pages.map((p) => ({
        ...blankPage(), ...p,
        stickers: Array.isArray(p.stickers) ? p.stickers.slice(-16).map((st) => ({ tab: st.tab, tile: st.tile, x: st.x, y: st.y, scale: st.scale || 1 })) : []
      })) : [blankPage(), blankPage()],
      photos: Array.isArray(a.photos) ? dedupePhotos(a.photos) : [],
      template: clamp(Number(a.template) || 0, 0, TEMPLATES.length - 1),
      space: a.space || "",
      text: { tab: 0, font: 0, color: 0, size: 1, align: 0, bold: false, italic: false, ...(a.text || {}) }
    };
  }
  function loadAlbum(i) {
    const a = S.albums[i]; if (!a) return;
    S.title = a.title || "";
    S.cover = { ...a.cover }; S.bg = { ...a.bg };
    S.pages = JSON.parse(JSON.stringify(a.pages)).map((p) => ({ ...blankPage(), ...p }));
    if (S.pages.length < 2) while (S.pages.length < 2) S.pages.push(blankPage());
    S.photos = collectAlbumPhotos(a);
    S.template = a.template || 0; S.space = a.space || ""; S.text = { ...a.text };
    S.made = true; S.albumIndex = i; S.page = 0; S.spread = 1; S.selectedSticker = -1; ED.slide = null;
    history.undo.length = history.redo.length = 0;
  }
  function resetWorkingAlbum() {
    S.title = "";
    S.cover = { color: 0, custom: "", pos: 0, photo: "" };
    S.bg = { kind: "wood", index: -1, custom: "", photo: "" };
    S.pages = []; S.text = { tab: 0, font: 0, color: 0, size: 1, align: 0, bold: false, italic: false };
    S.template = 0; S.space = ""; S.photos = []; S.made = false; S.albumIndex = -1;
    S.page = 0; S.spread = 1; S.selectedSticker = -1; ED.slide = null;
  }

  function call(name, ...args) {
    try { if (window.JRLX && typeof window.JRLX[name] === "function") return window.JRLX[name](...args); } catch (e) {}
    return undefined;
  }

  let saveTs = 0;
  function save() {
    commitAlbum();
    const ts = Date.now();
    saveTs = ts;
    const payload = { albums: S.albums, ts };
    AlbumDB.set("albums", payload);
    try {
      const json = JSON.stringify(payload);
      if (json.length < 1400000) call("save", STORE_KEY, payload);
      else call("save", STORE_KEY, { idbOnly: true, count: S.albums.length, ts });
    } catch (e) {
      call("save", STORE_KEY, { idbOnly: true, count: S.albums.length, ts });
    }
  }
  function loadSync() {
    const d = call("load", STORE_KEY, null);
    if (!d) return { mode: "empty", ts: 0 };
    if (Array.isArray(d.albums)) {
      S.albums = d.albums.map(normalizeAlbum);
      return { mode: d.ts ? "synced" : "external", ts: d.ts || 0 };
    }
    if (d.idbOnly) return { mode: "idb", ts: d.ts || 0 };
    return { mode: "empty", ts: 0 };
  }
  async function loadAsync(syncInfo) {
    const rec = await AlbumDB.get("recent_stickers");
    if (Array.isArray(rec) && rec.length) S.recentStickers = rec.slice(0, 11);
    if (syncInfo.mode === "empty") {
      // 外部清空了 localStorage 时保持干净状态
      AlbumDB.set("albums", { albums: [], ts: Date.now() });
      return;
    }
    if (syncInfo.mode === "external") {
      // 外部脚本直接写入了 localStorage：同步一份进 IndexedDB
      AlbumDB.set("albums", { albums: S.albums, ts: Date.now() });
      return;
    }
    const idb = await AlbumDB.get("albums");
    if (idb && Array.isArray(idb.albums) && (syncInfo.mode === "idb" || (idb.ts || 0) >= syncInfo.ts)) {
      if (saveTs === 0) {
        S.albums = idb.albums.map(normalizeAlbum);
        if (S.stage === "home") render("none");
      }
    }
  }

  function toast(msg) {
    if (window.JRLX && window.JRLX.embedded) { call("toast", msg); return; }
    toastEl.textContent = msg;
    toastEl.classList.add("show");
    clearTimeout(toast.t);
    toast.t = setTimeout(() => toastEl.classList.remove("show"), 2000);
  }

  function spring(from, to, { k = 170, c = 20, v = 0, onUpdate, onDone, eps = 0.0008 } = {}) {
    let x = from, vel = v, last = performance.now(), id;
    const step = (now) => {
      const dt = Math.min(0.032, (now - last) / 1000); last = now;
      const a = -k * (x - to) - c * vel; vel += a * dt; x += vel * dt;
      if (Math.abs(x - to) < eps && Math.abs(vel) < eps * 10) { onUpdate(to); if (onDone) onDone(); return; }
      onUpdate(x); id = requestAnimationFrame(step);
    };
    id = requestAnimationFrame(step);
    return { stop: () => cancelAnimationFrame(id) };
  }

  /* ================= 叠加元素小工具 ================= */

  let V = null;
  const px = (n) => `${n}px`;
  function place(node, x, y, w, h) { Object.assign(node.style, { left: px(x), top: px(y), width: px(w), height: px(h) }); return node; }
  function el(tag, cls, parent) { const n = document.createElement(tag); if (cls) n.className = cls; (parent || V.deco).appendChild(n); return n; }
  function hot(x, y, w, h, action, label, data) {
    const b = el("button", "hot", V.ui);
    b.type = "button"; b.setAttribute("aria-label", label);
    if (action) b.dataset.act = action;
    if (data) Object.entries(data).forEach(([k, v]) => { b.dataset[k] = String(v); });
    return place(b, x, y, w, h);
  }
  function patch(x, y, w, h, color, radius) {
    const p = place(el("i", "patch"), x, y, w, h);
    p.style.background = color; if (radius) p.style.borderRadius = px(radius);
    return p;
  }
  function swatch(x, y, size, color, selected) {
    const s = place(el("i", "swatch"), x, y, size, size);
    s.style.background = color;
    if (/^#f[0-9a-f]{5}$/i.test(color) || color.toLowerCase() === "#ffffff") s.style.boxShadow = "inset 0 0 0 1px rgba(0,0,0,.24)";
    if (selected) ring(x, y, size);
  }
  function ring(x, y, size) { place(el("i", "ring"), x, y, size, size); }
  function photo(url, x, y, w, h, radius) {
    const img = place(el("img", "photo"), x, y, w, h);
    img.src = url; img.alt = ""; if (radius) img.style.borderRadius = px(radius);
    return img;
  }
  function backIcon(x, y) {
    const b = place(el("button", "back-icon", V.ui), x, y, 32, 32);
    b.type = "button"; b.dataset.act = "back"; b.setAttribute("aria-label", "返回");
  }
  function backPill(x, y, text) {
    const b = el("button", "back-pill", V.ui);
    b.type = "button"; b.dataset.act = "back"; b.textContent = text;
    Object.assign(b.style, { left: px(x), top: px(y) });
  }
  function sheetShell(top) {
    const card = el("div", "sheet-card");
    card.style.top = px(top);
    el("i", "sheet-handle", card);
    return card;
  }

  const rectContains = (o, r) => r[0] >= o[0] && r[1] >= o[1] && r[0] + r[2] <= o[0] + o[2] && r[1] + r[3] <= o[1] + o[3];
  function maskHoles(...rects) {
    const all = [[0, 0, 402, STATUS_H], ...rects];
    const kept = all.filter((r, i) => !all.some((o, j) => j !== i && rectContains(o, r)));
    const rectPath = ([x, y, w, h]) => `M${x} ${y}H${x + w}V${y + h}H${x}Z`;
    const d = `M0 0H402V874H0Z ${kept.map(rectPath).join(" ")}`;
    V.img.style.clipPath = `path(evenodd, "${d}")`;
  }

  /* ================= 图标与顶栏 / 工具栏 ================= */

  const ICONS = {
    share: '<path d="M12 3.5v10.5M7.6 7.9 12 3.5l4.4 4.4M5.5 12.5v6.2c0 .9.7 1.6 1.6 1.6h9.8c.9 0 1.6-.7 1.6-1.6v-6.2"/>',
    check: '<path d="M5 12.8l4.3 4.2L19.2 7.2"/>',
    undo: '<path d="M8.8 14.2 4.6 10l4.2-4.2"/><path d="M4.6 10h9.6a5.2 5.2 0 0 1 0 10.4H11"/>',
    redo: '<path d="M15.2 14.2 19.4 10l-4.2-4.2"/><path d="M19.4 10H9.8a5.2 5.2 0 0 0 0 10.4H13"/>',
    cover: `<path d="M12 5.2c-2-1.3-4.6-1.4-7-.8v13.4c2.4-.6 5-.5 7 .8 2-1.3 4.6-1.4 7-.8V4.4c-2.4-.6-5-.5-7 .8Z" fill="${MUS}" opacity=".32"/><path d="M12 5.2v13.4M5 4.4v13.4c2.4-.6 5-.5 7 .8 2-1.3 4.6-1.4 7-.8V4.4" fill="none" stroke="${INK}" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/>`,
    bg: `<rect x="2.6" y="3.4" width="18.8" height="15.2" rx="2" fill="none" stroke="${INK}" stroke-width="1.5"/><circle cx="7.6" cy="7.6" r="1.8" fill="${MUS}"/><path d="M3.6 16.2l4.4-5 3.6 3.6 2.6-3.4 5.2 5.6" fill="none" stroke="${INK}" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/>`,
    materials: `<path d="M12 2.6l1.9 4.1 4.5.5-3.3 3.2.8 4.5-3.9-2.1-3.9 2.1.8-4.5-3.3-3.2 4.5-.5Z" fill="${TER}" stroke="${INK}" stroke-width="1.3" stroke-linejoin="round"/>`,
    edit: `<rect x="3" y="3" width="12.4" height="12.4" rx="1.4" fill="${SAGE}" opacity=".32" stroke="${INK}" stroke-width="1.3"/><path d="M13 12.6 18 7.6a1.7 1.7 0 0 0 0-2.4l-1-1a1.7 1.7 0 0 0-2.4 0l-5 5-.9 3.6Z" fill="#fff" stroke="${INK}" stroke-width="1.4" stroke-linejoin="round"/>`,
    text: `<path d="M3.6 5h16.8M7.8 5v14M3.6 19h7.2" fill="none" stroke="${INK}" stroke-width="1.7" stroke-linecap="round"/><circle cx="17.5" cy="15.5" r="3" fill="${MUS}" opacity=".85"/>`,
    spread: `<path d="M12 6c-2-1.3-4.6-1.5-7.2-.9v12c2.6-.6 5.2-.4 7.2.9 2-1.3 4.6-1.5 7.2-.9v-12C16.6 4.5 14 4.7 12 6Z" fill="none" stroke="${INK}" stroke-width="1.5"/><path d="M12 6v12" stroke="${INK}" stroke-width="1.3"/>`,
    single: `<rect x="3.6" y="3" width="16.8" height="18" rx="1.6" fill="none" stroke="${INK}" stroke-width="1.5"/><circle cx="8.6" cy="8.4" r="1.9" fill="none" stroke="${INK}" stroke-width="1.3"/><path d="M4.6 16.4l4.6-4.8 3.6 3.6 2-2.8 4.6 4.6" fill="none" stroke="${INK}" stroke-width="1.4" stroke-linejoin="round"/>`,
    video: `<rect x="3" y="5" width="13.4" height="14" rx="2" fill="none" stroke="${INK}" stroke-width="1.5"/><path d="M16.4 10.2 21 7.4v9.2l-4.6-2.8Z" fill="none" stroke="${INK}" stroke-width="1.4" stroke-linejoin="round"/>`,
    pdf: `<path d="M6.4 2.4h8.4l4 4v15.2H6.4Z" fill="#fff" stroke="${INK}" stroke-width="1.5" stroke-linejoin="round"/><path d="M14.8 2.4v4h4" fill="none" stroke="${INK}" stroke-width="1.3"/><path d="M9 12.4h6.8M9 15.2h6.8M9 18h4" stroke="${MUS}" stroke-width="1.5" stroke-linecap="round"/>`
  };
  const svg = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;
  function pbtn(x, y, w, h, action, label, content) {
    const b = place(el("button", "pbtn", V.ui), x, y, w, h);
    b.type = "button"; b.dataset.act = action; b.setAttribute("aria-label", label);
    b.innerHTML = ICONS[content] ? svg(content) : content;
    return b;
  }
  function undoPair(x, y) {
    const box = place(el("div", "pbtn pair", V.ui), x, y, 94, 45);
    [["undo", "撤销", !history.undo.length], ["redo", "重做", !history.redo.length]].forEach(([actName, label, off]) => {
      const b = el("button", "", box);
      b.type = "button"; b.dataset.act = actName; b.setAttribute("aria-label", label); b.innerHTML = svg(actName);
      if (off) b.classList.add("off");
    });
    box.insertBefore(document.createElement("i"), box.lastChild);
  }
  function toolbarStrip(x, y, w, h) { place(el("i", "toolbar-strip"), x, y, w, h); }
  function toolBtn(x, y, w, h, action, label, iconKey) {
    const b = place(el("button", "toolbtn", V.ui), x, y, w, h);
    b.type = "button"; b.dataset.act = action; b.setAttribute("aria-label", label);
    b.innerHTML = svg(iconKey) + `<span>${label}</span>`;
    return b;
  }
  function bookTopBar(doneAct, extraHoles, doneText) {
    maskHoles([0, 0, 402, 140], ...(extraHoles || []));
    backIcon(22, 50);
    pbtn(264, 46, 46, 42, "open-export", "保存与导出", "share");
    pbtn(320, 48, 60, 38, doneAct, doneText || "完成", doneText || "完成");
  }
  function editTopBar2(extraHoles) {
    maskHoles([0, 0, 402, 136], ...(extraHoles || []));
    backIcon(20, 50);
    pbtn(76, 48, 50, 40, "to-preview", "完成编辑，看总览", "check");
    undoPair(132, 48);
  }

  /* ================= 通用背景 / 书本 / 色板 / 页面绘制 ================= */

  function bgStyle() {
    const b = S.bg;
    if (b.kind === "photo" && b.photo) return `center / cover no-repeat url("${b.photo}")`;
    if (b.kind === "swatch") return b.index === 6 && b.custom ? b.custom : (C.bgFill[b.index] || C.bgFill[0]);
    if (b.kind === "card") return `center / cover url("${IMG(b.index === 4 ? "bg_polka" : b.index === 5 ? "bg_water" : C.bgCards[b.index] || "bg_wood")}")`;
    return `center / cover url("${IMG("bg_wood")}")`;
  }

  const BOOKS = { big: { r: [83, 250, 236, 295] }, small: { r: [116, 150, 172, 215] }, thumb: { r: [2, 0, 36, 45] } };
  const SHELF_SLOT = { w: 92, h: 112, x0: 24, gapX: 26, bottoms: [215, 420, 620] };
  function shelfRect(slotIdx) {
    const row = Math.floor(slotIdx / 3), col = slotIdx % 3, B = SHELF_SLOT.bottoms;
    const bottom = row < B.length ? B[row] : B[B.length - 1];
    return [SHELF_SLOT.x0 + col * (SHELF_SLOT.w + SHELF_SLOT.gapX), bottom - SHELF_SLOT.h, SHELF_SLOT.w, SHELF_SLOT.h];
  }
  const resolveRect = (sizeOrRect) => (Array.isArray(sizeOrRect) ? sizeOrRect : BOOKS[sizeOrRect].r);
  const COVER_PHOTO = [[0.22, 0.085, 0.66, 0.31], [0.57, 0.085, 0.32, 0.39]];
  const BAKED_BOOK = { appearance: [40, 222, 330, 356], panel: [90, 140, 232, 256] };
  const lastPhotoRect = {};
  function albumCoverColor(a) { return a.cover.color === 5 && a.cover.custom ? a.cover.custom : (C.coverSwatches[a.cover.color] || C.coverSwatches[0]); }
  function albumCoverPhotoURL(a) {
    return a.cover.photo || (a.pages && a.pages[0] && a.pages[0].photo) || (a.photos && a.photos[0] && a.photos[0].url) || IMG("cover_photo");
  }
  function coverPhotoRect(sizeOrRect, album) {
    const [, , w, h] = resolveRect(sizeOrRect), p = COVER_PHOTO[album.cover.pos ? 1 : 0];
    return [p[0] * w, p[1] * h, p[2] * w, p[3] * h];
  }
  function bookNode(sizeOrRect, album, parent) {
    album = album || S;
    const [x, y, w, h] = resolveRect(sizeOrRect), k = w / 236;
    const node = place(document.createElement("div"), x, y, w, h);
    node.className = "book";
    node.style.filter = `drop-shadow(0 ${2 * k}px ${2.5 * k}px rgba(42,23,8,.22)) drop-shadow(${3 * k}px ${12 * k}px ${14 * k}px rgba(42,23,8,.3))`;
    const cover = `url("${IMG("book_cover")}") 0 0 / 100% 100% no-repeat`;
    const paper = document.createElement("i"); paper.className = "book-layer"; paper.style.background = cover; node.appendChild(paper);
    if (album.cover.color !== 0 && !(album.cover.color === 5 && !album.cover.custom)) {
      const t = document.createElement("i"); t.className = "book-layer tint";
      Object.assign(t.style, { background: albumCoverColor(album), opacity: ".88", webkitMask: cover, mask: cover });
      node.appendChild(t);
    }
    const r = coverPhotoRect([x, y, w, h], album);
    const socket = place(document.createElement("i"), r[0] - 2 * k, r[1] - 2 * k, r[2] + 4 * k, r[3] + 4 * k);
    socket.className = "cover-socket"; node.appendChild(socket);
    const img = place(document.createElement("img"), ...r);
    img.className = "cover-photo"; img.src = albumCoverPhotoURL(album); img.alt = "";
    Object.assign(img.style, {
      borderWidth: px(Math.max(1, 1.6 * k)),
      boxShadow: `inset 0 ${2 * k}px ${4 * k}px rgba(0,0,0,.4), inset 0 ${-k}px ${2 * k}px rgba(255,255,255,.3), inset ${k}px 0 ${2 * k}px rgba(0,0,0,.16)`
    });
    node.appendChild(img);
    node.photoImg = img;
    (parent || V.deco).appendChild(node);
    return node;
  }
  function bookCover(sizeOrRect, album) {
    album = album || S;
    const node = bookNode(sizeOrRect, album);
    const key = Array.isArray(sizeOrRect) ? sizeOrRect.join(",") : sizeOrRect;
    const rect = coverPhotoRect(sizeOrRect, album), prev = lastPhotoRect[key];
    if (prev && prev.join() !== rect.join()) {
      const css = (q) => ({ left: px(q[0]), top: px(q[1]), width: px(q[2]), height: px(q[3]) });
      node.photoImg.animate([css(prev), css(rect)], { duration: 420, easing: "cubic-bezier(.2,.8,.2,1)" });
    }
    lastPhotoRect[key] = rect;
    return node;
  }

  function swatchRow(colors, selected, custom, y = 523, coverBg = true) {
    if (coverBg) patch(28, y - 4, 300, 38, C.panel);
    colors.forEach((c, i) => {
      const last = i === colors.length - 1;
      if (last && !custom) {
        const s = place(el("i", "swatch"), 35 + 43 * i, y, 28, 28);
        s.style.background = "conic-gradient(#e86f6f, #e8c46f, #8fd07a, #6fc3e8, #8e8fe0, #e07ad0, #e86f6f)";
        if (selected === i) ring(35 + 43 * i, y, 28);
      } else swatch(35 + 43 * i, y, 28, last ? custom : c, i === selected);
    });
  }

  // 通用 16 色浮层调色板（封面 / 背景 / 图片处理全部通用，零错位）
  function renderPalettePop(kind, topY) {
    const bd = el("button", "palette-backdrop", V.ui);
    bd.type = "button"; bd.dataset.act = "close-palette"; bd.setAttribute("aria-label", "收起色板");
    const pop = el("div", "palette-pop", V.ui);
    Object.assign(pop.style, { right: "24px", top: px(topY) });
    const current = kind === "cover" ? S.cover.custom : kind === "background" ? S.bg.custom : curPage().bgColorCustom;
    C.palette.forEach((hex, idx) => {
      const cell = el("button", "palette-cell" + (current === hex ? " on" : ""), pop);
      cell.type = "button"; cell.style.background = hex;
      cell.dataset.act = "palette-color"; cell.dataset.i = String(idx); cell.dataset.palette = kind;
      cell.setAttribute("aria-label", `颜色 ${idx + 1}`);
    });
  }

  function pageBgColor(page, tplIdx = S.template) {
    if (!page || page.bgColorIndex === 0) return (TEMPLATE_PRESETS[tplIdx] || TEMPLATE_PRESETS[0]).pageBg;
    if (page.bgColorIndex === 5 && page.bgColorCustom) return page.bgColorCustom;
    return C.peSwatches[page.bgColorIndex] || "#ffffff";
  }

  // 绘制一页（完全去掉旧版白色 patch 疤痕；支持模板装饰、描边、柔边抠图、可交互贴纸）
  function drawPage(parent, rect, page, o = {}) {
    const [x, y, w, h] = rect, k = w / 335, tpl = S.template || 0;
    const L = page && page.photo ? LAYOUT.photo : LAYOUT.plain;
    const has = !!(page && (page.photo || page.stickers.length || page.text.trim()));
    const mk = (tag, cls) => { const n = document.createElement(tag); if (cls) n.className = cls; parent.appendChild(n); return n; };

    if (o.shadow) place(mk("i", "page-card-shadow"), x, y, w, h);
    const bg = place(mk("i", "page-bg"), x, y, w, h);
    bg.style.background = pageBgColor(page, tpl);

    // 花园手记：页面内圈植物细线框
    if (tpl === 2 && !o.tiny) {
      const m = Math.max(4, 12 * k);
      place(mk("i", "tpl-garden-frame"), x + m, y + m, w - m * 2, h - m * 2);
    }

    if (o.placeholder) {
      const ph = place(mk("span", "page-ph"), x, y + h * 0.42, w, h * 0.16);
      ph.innerHTML = "<b>+</b>添加内容"; ph.dataset.role = "page-ph"; ph.hidden = has;
      ph.style.fontSize = px(Math.max(6, 13 * k));
    }
    if (!page) return;

    if (page.photo) {
      const r = L.photo;
      const px0 = x + r[0] * w, py0 = y + r[1] * h, pw = r[2] * w, ph = r[3] * h;
      if (tpl === 1 && !o.tiny) {
        // 乡野胶片：留白相纸相框
        const pad = Math.max(2, 6 * k);
        const frame = place(mk("i", "patch"), px0 - pad, py0 - pad, pw + pad * 2, ph + pad * 2.8);
        frame.style.background = "#fffdf9";
        frame.style.boxShadow = `0 ${Math.max(1, 2 * k)}px ${Math.max(2, 6 * k)}px rgba(42,23,8,.16)`;
        frame.style.borderRadius = px(Math.max(1, 2 * k));
      }
      const img = place(mk("img", "photo"), px0, py0, pw, ph);
      img.src = page.photo; img.alt = "";
      img.style.borderRadius = px(tpl === 2 ? Math.max(3, 12 * k) : Math.max(1, 3 * k));
      if (page.strokeWidth) {
        img.style.border = `${Math.max(0.8, STROKE_PX[page.strokeWidth] * k)}px solid ${C.strokePalette[page.strokeColorIndex] || "#333"}`;
      }
      if (page.cutout) {
        const m = "radial-gradient(ellipse 72% 68% at 50% 48%, #000 56%, transparent 100%)";
        img.style.webkitMaskImage = m; img.style.maskImage = m;
      }
      if (tpl === 0 && !o.tiny) {
        // 旅行手账：顶部半透明胶带
        place(mk("i", "tpl-tape"), px0 + pw * 0.34, py0 - Math.max(2, 6 * k), pw * 0.32, Math.max(4, 13 * k));
      } else if (tpl === 1 && !o.tiny && k >= 0.35) {
        const fm = mk("span", "tpl-film-mark");
        fm.textContent = "'09 · FILM";
        Object.assign(fm.style, { left: px(px0 + pw - 58 * k), top: px(py0 + ph + 2 * k), fontSize: px(Math.max(6, 9 * k)) });
      }
    }

    if (!o.interactiveStickers) {
      page.stickers.forEach((st) => {
        const url = stickerURL(st);
        if (!url) return;
        const img = mk("img", "sticker");
        const sc = st.scale || 1;
        const size = (o.tiny ? 58 * k : Math.max(18, 58 * k)) * sc;
        img.src = url; img.alt = "";
        Object.assign(img.style, { left: px(x + st.x * w), top: px(y + st.y * h), width: px(size), height: px(size) });
      });
    }

    const t = mk("div", "page-text"), r = L.text;
    t.dataset.role = "page-text"; t.dataset.k = String(k); t.dataset.tiny = o.tiny ? "1" : "";
    place(t, x + r[0] * w, y + r[1] * h, r[2] * w, r[3] * h);
    styleText(t, k, page.text, o.tiny);
    t.hidden = !page.text.trim();
  }

  function drawSpreadPreview(rLeft, rRight, spreadIndex, o = {}) {
    const L = 2 * (spreadIndex - 1);
    const box = [rLeft[0], rLeft[1], rLeft[2] + rRight[2], rLeft[3]];
    place(el("i", "spread-box"), ...box);
    drawPage(V.deco, rLeft, S.pages[L] || blankPage(), o);
    drawPage(V.deco, rRight, S.pages[L + 1] || blankPage(), o);
    place(el("i", "spread-spine"), rLeft[0] + rLeft[2] - 8, rLeft[1], 16, rLeft[3]);
  }

  function styleText(node, k, value, tiny) {
    const f = FONTS[S.text.font] || FONTS[0];
    node.textContent = value;
    Object.assign(node.style, {
      fontFamily: f.css, fontWeight: S.text.bold ? 700 : f.weight, fontStyle: S.text.italic ? "italic" : "normal",
      fontSize: px(tiny ? TEXT_SIZES[S.text.size] * k : Math.max(7, TEXT_SIZES[S.text.size] * k)),
      color: C.textColors[S.text.color] || C.textColors[0],
      justifyContent: S.text.align === 1 ? "center" : "flex-start", textAlign: S.text.align === 1 ? "center" : "left",
      padding: tiny ? "0" : ""
    });
  }

  function panelLabels(title, groups) {
    patch(56, 450, 120, 34, C.panel); patch(44, 493, 96, 26, C.panel); patch(44, 566, 96, 28, C.panel);
    const t = el("span", "panel-title"); t.textContent = title; Object.assign(t.style, { left: "35px", top: "455px" });
    groups.forEach((g, i) => { const n = el("span", "panel-label"); n.textContent = g; Object.assign(n.style, { left: "35px", top: px(i ? 570 : 497) }); });
  }

  /* ================= 每一屏 BUILD ================= */

  const BUILD = {
    home() {
      V.bg = `center / cover url("${IMG("home")}")`;
      V.shot = IMG("home");
      const totalPages = Math.max(1, Math.ceil(S.albums.length / 9));
      S.shelfPage = clamp(S.shelfPage, 0, totalPages - 1);
      const start = S.shelfPage * 9;
      const slice = S.albums.slice(start, start + 9);

      if (!S.albums.length) {
        S.managing = false;
        el("span", "shelf-empty-tip").textContent = "点下方 ＋ 制作你的第一本纪念册";
      } else {
        const mg = el("button", "back-pill shelf-manage", V.ui);
        mg.type = "button"; mg.dataset.act = "toggle-manage";
        mg.textContent = S.managing ? "完成" : "管理";
      }

      slice.forEach((a, slotIdx) => {
        const realIdx = start + slotIdx;
        const rect = shelfRect(slotIdx);
        bookNode(rect, a);
        const tag = place(el("span", "shelf-tag"), rect[0] + 2, rect[1] + rect[3] + 5, rect[2] - 4, 18);
        tag.textContent = albumTitleOf(a);
        if (S.managing) {
          const del = place(el("button", "shelf-del", V.ui), rect[0] + rect[2] - 12, rect[1] - 8, 24, 24);
          del.type = "button"; del.dataset.act = "delete-album"; del.dataset.i = String(realIdx);
          del.setAttribute("aria-label", `删除第 ${realIdx + 1} 本相册`);
          del.textContent = "×";
        } else {
          hot(...rect, "resume", `打开第 ${realIdx + 1} 本相册`, { i: realIdx });
        }
      });

      if (totalPages > 1) {
        const pager = el("div", "shelf-pager", V.ui);
        const prev = el("button", "", pager); prev.type = "button"; prev.textContent = "‹"; prev.disabled = S.shelfPage <= 0;
        prev.dataset.act = "shelf-page"; prev.dataset.d = "-1";
        el("span", "", pager).textContent = `书架 ${S.shelfPage + 1}/${totalPages}`;
        const next = el("button", "", pager); next.type = "button"; next.textContent = "›"; next.disabled = S.shelfPage >= totalPages - 1;
        next.dataset.act = "shelf-page"; next.dataset.d = "1";
      }

      hot(140, 639, 86, 88, "open-entry", "新建或导入相册");
    },

    entry() {
      V.bg = `center / cover url("${IMG("home")}")`;
      V.shot = IMG("home");
      V.img.classList.add("blurred");
      el("i", "entry-shade");
      hot(0, 0, 402, 874, "back", "收起纸盘");
      backPill(18, 62, "‹ 返回书架");
      buildDisc();
    },

    spaces() {
      V.bg = `center / cover url("${IMG("bg_wood")}")`;
      el("div", "letters-bg");
      buildWheel();
      el("div", "box-inner-shadow", V.ui);
      backIcon(16, 70);
      const st = el("button", "straighten", V.ui);
      st.type = "button"; st.dataset.act = "straighten"; st.setAttribute("aria-pressed", String(WHEEL.straight));
      st.innerHTML = '<span class="chk"><svg viewBox="0 0 18 18"><path d="M4 9.4 L7.6 12.8 L14 5.6" fill="none" stroke="#f4ecdd" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></span>摆正中间那封';
      el("p", "letters-count", V.ui).textContent = `来信 · ${WHEEL.letters.length} 封`;
      const pick = place(el("button", "pick-btn", V.ui), 32, 790, 340, 52);
      pick.type = "button"; pick.dataset.act = "pick-space"; pick.setAttribute("aria-label", "选择这个空间");
      Object.assign(pick.style, { backgroundImage: `url("${IMG("spaces_pick")}")`, backgroundPosition: "-32px -790px" });
    },

    // 选模板：代码绘制完整圆角白底面板（彻底消灭顶部深色木纹断层条与文字遮挡）
    template() {
      V.bg = `center / cover url("${IMG("bg_wood")}")`;
      const previewBook = bookNode([83, 138, 236, 295], {
        cover: {
          color: TEMPLATE_PRESETS[S.template].coverColor,
          custom: TEMPLATE_PRESETS[S.template].coverCustom,
          pos: TEMPLATE_PRESETS[S.template].coverPos,
          photo: (S.photos[0] && S.photos[0].url) || ""
        },
        pages: []
      });
      previewBook.style.filter += " blur(3px)";
      previewBook.style.opacity = ".92";

      hot(0, 0, 402, 402, "close-sheet", "收起");
      const card = sheetShell(402);
      el("div", "sheet-head-title", card).textContent = "选择模板风格";
      if (S.source === "import" && S.photos.length) {
        el("span", "tpl-badge", card).textContent = `${S.space.replace(/^给\s*/, "")} · 已带上 ${S.photos.length} 张照片`;
      }
      card.dataset.templateName = TEMPLATES[S.template];

      const xBtn = el("button", "sheet-x", V.ui);
      xBtn.type = "button"; xBtn.dataset.act = "close-sheet"; xBtn.setAttribute("aria-label", "关闭");
      xBtn.textContent = "×"; xBtn.style.top = "416px";

      const acts = el("div", "sheet-actions", V.ui);
      const cancel = el("button", "sbtn ghost", acts);
      cancel.type = "button"; cancel.dataset.act = "close-sheet"; cancel.textContent = "取消";
      const ok = el("button", "sbtn primary", acts);
      ok.type = "button"; ok.dataset.act = "pick-template"; ok.textContent = "选择";

      buildCarousel();
    },

    // 上传照片：代码绘制圆角白底面板 + 可删除单张照片 + 永不遮挡标题
    photos() {
      V.bg = `center / cover url("${IMG("bg_wood")}")`;
      const previewBook = bookNode([83, 138, 236, 295], {
        cover: {
          color: TEMPLATE_PRESETS[S.template].coverColor,
          custom: TEMPLATE_PRESETS[S.template].coverCustom,
          pos: TEMPLATE_PRESETS[S.template].coverPos,
          photo: (S.photos[0] && S.photos[0].url) || ""
        },
        pages: []
      });
      previewBook.style.filter += " blur(3px)";
      previewBook.style.opacity = ".92";

      hot(0, 0, 402, 402, "close-sheet", "收起");
      const card = sheetShell(402);
      el("div", "sheet-head-title", card).textContent = "上传照片";
      el("div", "sheet-sub", card).textContent = S.photos.length
        ? `已选 ${S.photos.length} 张照片（点 × 可移除，点 ＋ 继续添加）`
        : "选择你想要放进纪念册的照片";

      const xBtn = el("button", "sheet-x", V.ui);
      xBtn.type = "button"; xBtn.dataset.act = "close-sheet"; xBtn.setAttribute("aria-label", "关闭");
      xBtn.textContent = "×"; xBtn.style.top = "416px";

      if (!S.photos.length) {
        const empty = el("button", "up-empty", V.ui);
        empty.type = "button"; empty.dataset.act = "add-photos"; empty.setAttribute("aria-label", "选择照片");
        empty.style.top = "504px";
        empty.innerHTML = `<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="M21 15l-5-5L5 20"/></svg><span>点击选择本地照片（可多选）</span>`;
      } else {
        const grid = el("div", "up-grid", V.ui);
        grid.style.top = "500px";
        S.photos.forEach((p, idx) => {
          const item = el("div", "up-item", grid);
          const img = el("img", "", item); img.src = p.url; img.alt = p.name || "";
          const del = el("button", "up-del", item);
          del.type = "button"; del.dataset.act = "remove-upload-photo"; del.dataset.i = String(idx);
          del.setAttribute("aria-label", `移除第 ${idx + 1} 张照片`);
          del.textContent = "×";
        });
        const add = el("button", "up-add", grid);
        add.type = "button"; add.dataset.act = "add-photos"; add.setAttribute("aria-label", "继续添加照片");
        add.innerHTML = "<b>+</b><span>添加</span>";
      }

      const acts = el("div", "sheet-actions", V.ui);
      const prev = el("button", "sbtn ghost", acts);
      prev.type = "button"; prev.dataset.act = "back"; prev.textContent = "上一步";
      const next = el("button", "sbtn primary", acts);
      next.type = "button"; next.dataset.act = "to-binding"; next.textContent = "选好了";
    },

    // 装订中：干净的纸质居中装订卡片，零顶部色差断层
    binding() {
      V.bg = `center / cover url("${IMG("bg_wood")}")`;
      const card = el("div", "bind-card");
      card.innerHTML = `
        <svg viewBox="0 0 64 64" aria-hidden="true">
          <path d="M32 22 C24 18 14 19 8 23 V48 C14 44 24 43 32 47 C40 43 50 44 56 48 V23 C50 19 40 18 32 22 Z"/>
          <path d="M32 22 V47"/>
          <path d="M32 20 C32 13 36 8 42 7 C40 13 36 17 32 20 Z" fill="${SAGE}" opacity=".55"/>
        </svg>
        <div class="bind-title">装订中…</div>
        <div class="bind-sub">正在用「${TEMPLATES[S.template]}」装订 ${S.pages.filter((p) => p.photo).length || 1} 张照片</div>`;
      const dots = el("div", "bind-dots", card);
      for (let i = 0; i < 5; i++) {
        const d = el("i", "", dots);
        d.animate([{ background: C.dotDark }, { background: C.dotDark, offset: 0.2 }, { background: C.dotLight, offset: 0.3 }, { background: C.dotLight }], { duration: 1000, delay: i * 200, iterations: Infinity });
      }
    },

    // 合上的相册（外观）
    appearance() {
      V.bg = bgStyle(); V.shot = IMG("appearance_fg");
      bookTopBar("open-book", [BAKED_BOOK.appearance, [0, 704, 402, 170]], "翻开");
      bookCover("big");
      hot(...BOOKS.big.r, "open-book", "翻开相册");
      const tip = el("span", "stage-tip");
      tip.textContent = "轻点相册翻开内页";
      tip.style.top = "568px";
      toolbarStrip(34, 748, 334, 108);
      toolBtn(52, 770, 145, 64, "open-cover", "封面", "cover");
      toolBtn(207, 770, 145, 64, "open-background", "背景", "bg");
    },

    cover() {
      V.bg = bgStyle(); V.shot = IMG(S.cover.pos ? "cover_fg_right" : "cover_fg");
      bookTopBar("close-sheet", [BAKED_BOOK.panel]);
      bookCover("small");
      panelLabels("封面设置", ["封皮颜色", "镂空位置"]);
      swatchRow(C.coverSwatches, S.cover.color, S.cover.custom);
      patch(74, 620, 19, 13, "#555", 1);
      patch(251, 620, 9, 14, "#555", 1);
      hot(0, 0, 402, 420, "close-sheet", "收起");
      C.coverSwatches.forEach((c, i) => hot(31 + 43 * i, 515, 38, 44, i === 5 ? "open-palette" : "cover-color", `封皮颜色：${COLOR_NAMES.cover[i]}`, { i, palette: "cover" }));
      hot(35, 603, 145, 76, "cover-pos", "镂空位置：上方", { i: 0 });
      hot(201, 603, 145, 76, "cover-pos", "镂空位置：右上", { i: 1 });
      hot(34, 713, 334, 48, "upload-cover", "上传封面图片");
      if (S.palette === "cover") renderPalettePop("cover", 392);
    },

    background() {
      V.bg = bgStyle(); V.shot = IMG("bg_fg");
      bookTopBar("close-sheet", [BAKED_BOOK.panel]);
      bookCover("small");
      panelLabels("背景设置", ["背景颜色", "图片素材"]);
      if (S.bg.kind !== "wood") {
        const reset = el("button", "bg-reset-btn", V.ui);
        reset.type = "button"; reset.dataset.act = "bg-reset"; reset.textContent = "恢复默认木纹";
      }
      swatchRow(C.bgSwatches, S.bg.kind === "swatch" ? S.bg.index : -1, S.bg.custom);
      patch(25, 594, 58, 90, C.panel);
      C.bgCards.forEach((name, i) => {
        const card = photo(IMG(name), 29 + 61 * i, 598, 50, 82, 6);
        card.classList.add("bg-thumb");
      });
      // 第 5、6 张素材卡（波点白底/水纹）补细边框，避免白底波点看不清
      for (let i = 4; i < 6; i++) place(el("i", "bg-card-outline"), 29 + 61 * i, 598, 50, 82);
      if (S.bg.kind === "card") place(el("i", "card-pick"), 29 + 61 * S.bg.index - 3, 595, 56, 88);
      hot(0, 0, 402, 420, "close-sheet", "收起");
      C.bgSwatches.forEach((c, i) => hot(31 + 43 * i, 515, 38, 44, i === 6 ? "open-palette" : "bg-color", `背景颜色：${COLOR_NAMES.background[i]}`, { i, palette: "background" }));
      for (let i = 0; i < 6; i++) hot(29 + 61 * i - 3, 595, 56, 88, "bg-card", `背景素材 ${i + 1}`, { i });
      hot(34, 710, 334, 48, "upload-background", "上传自己的图片作背景");
      if (S.palette === "background") renderPalettePop("background", 392);
    },

    // 单页放大编辑：跨页跟手滑动 + 贴纸可拖动/缩放/删除
    editor() {
      V.bg = bgStyle(); V.shot = IMG("editor");
      editTopBar2([[0, 136, 402, 738]]);
      const badge = el("button", "ed-page-badge", V.ui);
      badge.type = "button"; badge.dataset.act = "toggle-side";
      badge.textContent = `第 ${S.page + 1}/${S.pages.length} 页 · ${S.page % 2 ? "右页" : "左页"} ⇄`;
      buildEditorSpread();
      toolbarStrip(34, 748, 334, 108);
      toolBtn(40, 770, 101, 64, "open-materials", "素材", "materials");
      toolBtn(151, 770, 101, 64, "open-photo-edit", "编辑", "edit");
      toolBtn(262, 770, 101, 64, "open-text-edit", "文字", "text");
    },

    // 素材面板：保留 5 分类设计图 + 动态「最近」格 + 真实搜索浮层
    materials() {
      V.bg = bgStyle(); V.shot = IMG(`materials_${S.materialTab}`);
      drawPage(V.deco, PAGE.materials.r, curPage(), { shadow: true, placeholder: true });
      editTopBar2([[0, 136, 402, 325]]);
      hot(0, 0, 402, 461, "close-sheet", "收起素材面板");
      hot(225, 484, 98, 34, "search", "搜索素材");
      hot(340, 476, 52, 52, "close-sheet", "完成");
      [[20, 66], [88, 66], [155, 64], [220, 66], [288, 66]].forEach(([x, w], i) => hot(x, 536, w, 42, "material-tab", `素材分类：${MATERIAL_TABS[i]}`, { i }));

      if (S.materialTab === 0) {
        // 动态「最近」分类：第 0 格是导入照片，其余 11 格实时展示最近用过的贴纸
        hot(TILE_X[0], TILE_Y[0], 82, 79, "add-photos", "导入自己的照片");
        const grid = el("div", "mat-recent-grid", V.ui);
        S.recentStickers.slice(0, 11).forEach((st, idx) => {
          const tileIdx = idx + 1, r = Math.floor(tileIdx / 4), c = tileIdx % 4;
          const btn = place(el("button", "mat-recent-tile", grid), TILE_X[c] - 13, TILE_Y[r] - 593, 82, 79);
          btn.type = "button"; btn.dataset.act = "add-sticker";
          btn.dataset.tab = String(st.tab); btn.dataset.tile = String(st.tile);
          btn.setAttribute("aria-label", `添加最近素材 ${tileIdx}`);
          const url = stickerURL(st);
          if (url) { const img = el("img", "", btn); img.src = url; img.alt = ""; }
        });
      } else {
        TILE_Y.forEach((y, r) => TILE_X.forEach((x, c) => {
          const tile = r * 4 + c;
          if (tile === 0) hot(x, y, 82, 79, "add-photos", "导入自己的照片");
          else if (!(MATERIAL_EMPTY[S.materialTab] || []).includes(tile)) {
            hot(x, y, 82, 79, "add-sticker", `添加素材 ${tile}`, { tab: S.materialTab, tile });
          }
        }));
      }

      if (S.matSearchOpen) buildMaterialSearch();
    },

    // 图片处理面板（完全修复：补齐白色圆角底面板 + 可点击的一键抠图 + 可用调色板 + 横向滚动全部已选图片）
    photoEdit() {
      V.bg = bgStyle();
      editTopBar2();
      hot(0, 0, 402, 368, "close-sheet", "收起图片处理");
      photoEditPreview();

      // 白底圆角面板
      sheetShell(368);
      const page = curPage();

      place(el("span", "pe-label"), 31, 394, 150, 24).textContent = "页面背景色";
      swatchRow(C.peSwatches, page.bgColorIndex, page.bgColorCustom, 424, false);
      C.peSwatches.forEach((c, i) => hot(31 + 43 * i, 416, 38, 44, i === 5 ? "open-palette" : "pe-color", `页面背景色 ${i + 1}`, { i, palette: "pe" }));

      place(el("span", "pe-label"), 31, 474, 150, 24).textContent = "已选图片";
      if (page.photo) {
        const clr = el("button", "pe-clear-photo", V.ui);
        clr.type = "button"; clr.dataset.act = "clear-page-photo"; clr.style.top = "472px";
        clr.textContent = "移除本页图片";
      }
      const rail = el("div", "pe-photo-rail", V.ui);
      rail.style.top = "504px";
      S.photos.forEach((p, idx) => {
        const btn = el("button", "pe-thumb-btn" + (page.photo === p.url ? " on" : ""), rail);
        btn.type = "button"; btn.dataset.act = "photo-slot"; btn.dataset.i = String(idx);
        btn.setAttribute("aria-label", `换成已选照片 ${idx + 1}`);
        const img = el("img", "", btn); img.src = p.url; img.alt = p.name || "";
      });
      const addTile = el("button", "pe-add-tile", rail);
      addTile.type = "button"; addTile.dataset.act = "add-photos"; addTile.setAttribute("aria-label", "添加照片");
      addTile.textContent = "＋";

      place(el("span", "pe-label"), 31, 594, 150, 24).textContent = "图片描边";
      STROKE_PX.forEach((wpx, i) => {
        const kx = 38 + i * 72, dot = place(el("i", "pe-stroke-dot" + (page.strokeWidth === i ? " on" : "")), kx, 624, 38, 38);
        dot.style.boxShadow = wpx ? `inset 0 0 0 ${Math.max(2, wpx * 0.8)}px #3a332c` : "inset 0 0 0 1.5px #bbb";
        hot(kx - 4, 620, 46, 46, "stroke-width", wpx ? `描边粗细 ${wpx}px` : "不描边", { i });
      });

      place(el("span", "pe-label"), 31, 678, 150, 24).textContent = "描边颜色";
      C.strokePalette.forEach((c, i) => {
        swatch(35 + i * 44, 708, 28, c, i === page.strokeColorIndex);
        hot(31 + i * 44, 704, 36, 36, "stroke-color", `描边颜色 ${i + 1}`, { i });
      });

      // 关键修复：放入 V.ui 而不是 V.deco，彻底可点击！
      const cut = place(el("button", "pe-cutout" + (page.cutout ? " on" : ""), V.ui), 30, 762, 342, 44);
      cut.type = "button"; cut.dataset.act = "cutout";
      cut.textContent = page.cutout ? "已柔边抠图 · 点击还原" : "一键抠图";

      if (S.palette === "pe") renderPalettePop("pe", 360);
    },

    // 文字编辑面板
    textEdit() {
      V.bg = bgStyle(); V.shot = IMG(["text_font", "text_color", "text_size", "text_format"][S.text.tab]);
      drawPage(V.deco, PAGE.textEdit.r, curPage(), { shadow: true, placeholder: true });
      editTopBar2([[0, 136, 402, 335]]);
      hot(0, 0, 402, 471, "close-sheet", "收起文字面板");
      [[28, 58], [88, 50], [138, 50], [188, 52]].forEach(([x, w], i) => hot(x, 618, w, 42, "text-tab", ["字体", "颜色", "字号", "格式"][i], { i }));
      const t = S.text;
      if (t.tab === 0) [32, 124, 217, 308].forEach((x, i) => { if (i === t.font) place(el("i", "chip-pick"), x, 707, 81, 32); hot(x, 702, 81, 42, "text-font", FONTS[i].name, { i }); });
      if (t.tab === 1) C.textColors.forEach((c, i) => { if (i === t.color) ring(49 + 54 * i, 708, 30); hot(44 + 54 * i, 703, 40, 40, "text-color", `文字颜色 ${i + 1}`, { i }); });
      if (t.tab === 2) [45, 155, 265].forEach((x, i) => { if (i === t.size) place(el("i", "chip-pick"), x, 707, 88, 36); hot(x, 704, 88, 42, "text-size", ["小号", "标准", "大号"][i], { i }); });
      if (t.tab === 3) [32, 124, 217, 308].forEach((x, i) => {
        if ((i < 2 && t.align === i) || (i === 2 && t.bold) || (i === 3 && t.italic)) place(el("i", "chip-pick"), x, 707, 81, 32);
        hot(x, 702, 81, 42, "text-format", ["左对齐", "居中", "加粗", "斜体"][i], { i });
      });

      const page = curPage();
      const clr = el("button", "text-clear", V.ui);
      clr.type = "button"; clr.dataset.act = "clear-text"; clr.dataset.role = "text-clear";
      clr.textContent = "清空文字"; clr.hidden = !page.text.trim();
      const input = place(el("textarea", "text-input", V.ui), 21, 537, 360, 74);
      input.maxLength = 80; input.placeholder = "编辑你的段落文字"; input.value = page.text;
      input.style.background = C.inputBox;
      input.setAttribute("aria-label", "编辑相册文字");
      let snapped = false;
      input.addEventListener("input", () => {
        if (!snapped) { snapshot(); snapped = true; }
        curPage().text = input.value; save(); refreshText();
      });
    },

    // 打开的相册：全部页面总览（居中跨页 + 立体书脊 + 清晰纸质翻页条）
    preview() {
      const spread = clamp(S.spread, 1, spreadsCount()), L = 2 * (spread - 1);
      S.spread = spread;
      V.bg = bgStyle();
      bookTopBar("finish", [], "完成");
      drawSpreadPreview(PAGE.preview.r, PAGE.preview.r2, spread, { placeholder: true });

      const pill = el("div", "pager-pill", V.ui);
      const prev = el("button", "", pill);
      prev.type = "button"; prev.dataset.act = "turn"; prev.dataset.d = "-1"; prev.setAttribute("aria-label", "上一跨页");
      prev.innerHTML = '<i class="turn-icon"></i>';
      const pager = el("span", "pager", pill);
      pager.textContent = `${spread}/${spreadsCount()}`;
      const next = el("button", "", pill);
      next.type = "button"; next.dataset.act = "turn"; next.dataset.d = "1"; next.setAttribute("aria-label", "下一跨页");
      next.innerHTML = '<i class="turn-icon next"></i>';

      const tip = el("span", "stage-tip");
      tip.textContent = "点左页或右页放大编辑 · 左右滑翻页";
      tip.style.top = "564px";

      const book = hot(PAGE.preview.r[0], PAGE.preview.r[1], PAGE.preview.r[2] * 2, PAGE.preview.r[3], "", "点左页或右页进入编辑，左右滑动翻页");
      let x0 = null;
      book.addEventListener("pointerdown", (e) => { x0 = pt(e).x; });
      book.addEventListener("pointerup", (e) => {
        if (x0 == null) return;
        const x = pt(e).x, dx = x - x0; x0 = null;
        if (Math.abs(dx) > 30) turnPage(dx < 0 ? 1 : -1);
        else openPage(L + (x > 201 ? 1 : 0));
      });
      buildThumbStrip();
    },

    // 导出面板：顶部展示当前相册/跨页真实预览 + 4 个高清晰度真实可用导出入口
    export() {
      V.bg = bgStyle();
      bookTopBar("close-sheet");
      hot(0, 0, 402, 401, "close-sheet", "收起导出面板");

      if (S.base === "appearance") {
        bookCover([124, 134, 154, 192]);
      } else {
        drawSpreadPreview(PAGE.exportSpread.r, PAGE.exportSpread.r2, clamp(S.spread, 1, spreadsCount()), { placeholder: false });
      }

      const card = sheetShell(401);
      el("div", "sheet-head-title", card).textContent = "导出纪念册";
      el("div", "sheet-sub", card).textContent = `当前共 ${spreadsCount()} 个跨页（${S.pages.length} 页），选择格式导出`;

      const list = el("div", "export-list", V.ui);
      const curSpread = clamp(S.spread, 1, spreadsCount());
      const singlePageNum = S.base === "editor" ? S.page + 1 : 2 * (curSpread - 1) + 1;
      [
        { act: "export-jpg", mode: "spread", icon: "spread", title: "跨页拼图 .JPG", sub: `导出第 ${curSpread} 跨页高清拼图` },
        { act: "export-jpg", mode: "page", icon: "single", title: "单页图片 .JPG", sub: `导出第 ${singlePageNum} 页高清单页图` },
        { act: "export-video", mode: "", icon: "video", title: "翻页动画 .MP4", sub: "生成整本翻页预览动画并导出视频" },
        { act: "export-pdf", mode: "", icon: "pdf", title: "整本导出 .PDF", sub: "包含封面与全部跨页，适合打印装订" }
      ].forEach((item) => {
        const row = el("button", "export-row", list);
        row.type = "button"; row.dataset.act = item.act;
        if (item.mode) row.dataset.mode = item.mode;
        row.innerHTML = `<span class="export-ic">${svg(item.icon)}</span><span class="export-txt"><b>${item.title}</b><small>${item.sub}</small></span><span class="export-go">导出 ›</span>`;
      });
    }
  };

  /* ================= 图片处理顶部双页缩略 & 素材搜索 ================= */

  let lastPEInd = null;
  function photoEditPreview() {
    const pair = S.page - (S.page % 2), onLeft = S.page % 2 === 0;
    const r = onLeft ? PAGE.photoEdit.r : PAGE.photoEdit.r2;
    drawSpreadPreview(PAGE.photoEdit.r, PAGE.photoEdit.r2, Math.floor(pair / 2) + 1, { placeholder: true });
    const ind = place(el("i", "pe-pageind"), r[0] - 3, r[1] - 3, r[2] + 6, r[3] + 6);
    if (lastPEInd && lastPEInd.join() !== r.join()) {
      ind.animate([{ left: px(lastPEInd[0] - 3), top: px(lastPEInd[1] - 3) }, { left: px(r[0] - 3), top: px(r[1] - 3) }], { duration: 260, easing: "cubic-bezier(.2,.8,.2,1)" });
    }
    lastPEInd = r;
    hot(...PAGE.photoEdit.r, "select-page", "编辑左页", { side: 0 });
    hot(...PAGE.photoEdit.r2, "select-page", "编辑右页", { side: 1 });
  }

  function buildMaterialSearch() {
    const bar = el("div", "mat-search-bar", V.ui);
    const inp = el("input", "", bar);
    inp.type = "search"; inp.placeholder = "搜贴纸：笑脸、星星、花、边框、地图…";
    inp.value = S.matQuery;
    const closeBtn = el("button", "", bar);
    closeBtn.type = "button"; closeBtn.dataset.act = "close-search"; closeBtn.textContent = "取消";

    const pop = el("div", "mat-search-pop", V.ui);
    const grid = el("div", "mat-search-grid", pop);
    function fill() {
      grid.innerHTML = "";
      const q = S.matQuery.trim().toLowerCase();
      const matched = STICKER_CATALOG.filter((it) => !q || it.name.toLowerCase().includes(q) || it.kw.toLowerCase().includes(q));
      if (!matched.length) {
        const empty = el("div", "", pop);
        empty.style.cssText = "text-align:center;color:#8a7f74;font:13px var(--sans);padding:32px 0;";
        empty.textContent = "没有找到匹配贴纸，试试搜「星星」「花」「边框」「笑脸」";
        return;
      }
      matched.forEach((it) => {
        const tile = el("button", "mat-search-tile", grid);
        tile.type = "button"; tile.dataset.act = "add-sticker";
        tile.dataset.tab = String(it.tab); tile.dataset.tile = String(it.tile);
        tile.setAttribute("aria-label", `添加${it.name}`);
        const img = el("img", "", tile);
        const url = stickerURL(it);
        if (url) img.src = url;
        else ensureStickerURL(it).then((u) => { if (u) img.src = u; });
        el("span", "", tile).textContent = it.name;
      });
    }
    fill();
    inp.addEventListener("input", () => { S.matQuery = inp.value; fill(); });
    V.after = () => { try { inp.focus(); } catch (e) {} };
  }

  /* ================= 纸盘 ================= */

  const DISC = { q: 0, rot: 0, qAnim: null, rotAnim: null, root: null, wrap: null, disc: null, divider: null, opts: {}, busy: false };
  const DISC_RANGE = 330, DISC_SNAPS = [38, 0, -38];
  function buildDisc() {
    const wrap = el("div", "disc-wrap", V.ui), disc = el("div", "disc", wrap);
    el("div", "disc-paper", disc);
    const divider = el("div", "disc-divider", disc);
    const labels = el("div", "disc-labels", wrap);
    const opts = {};
    [["import", "导入", "从已有空间导出"], ["create", "创建", "创建空白相册"]].forEach(([k, b, s]) => {
      const o = el("button", "opt", labels);
      o.type = "button"; o.dataset.opt = k;
      o.innerHTML = `<b>${b}</b><span>${s}</span>`;
      opts[k] = o;
    });
    Object.assign(DISC, { root: V.el, wrap, disc, divider, opts, q: 0, rot: 0, busy: false });
    renderDisc(); renderDial();
    bindDisc(wrap);
    V.after = () => settleDisc(1);
  }
  function renderDisc() {
    if (!DISC.wrap) return;
    const q = DISC.q, u = 1 - clamp(q, 0, 1.2), over = Math.max(0, q - 1), lift = clamp(q, 0, 1);
    DISC.wrap.style.transform = `translate3d(${u * -26}px, ${u * (DISC_RANGE + 20) - over * 40}px, 0) perspective(1400px) rotateX(${u * 9}deg) rotate(${u * -5}deg) scale(${1 + over * 0.04})`;
    DISC.wrap.style.filter = `drop-shadow(0 ${-3 - lift * 9}px ${8 + lift * 16}px rgba(42,23,8,${0.18 + lift * 0.22}))`;
    DISC.root.querySelectorAll(".entry-shade, .back-pill").forEach((n) => { n.style.opacity = String(smooth(0, 0.8, q)); });
  }
  function renderDial() {
    if (!DISC.disc) return;
    const rot = DISC.rot;
    DISC.disc.style.transform = `rotate(${rot}deg)`;
    DISC.divider.style.opacity = String(clamp(1 - Math.abs(rot) / 22, 0, 1));
    [["import", -38], ["create", 38]].forEach(([k, base]) => {
      const a = base + rot, rad = a * Math.PI / 180, R = 178;
      const x = 300 + R * Math.sin(rad), y = 300 - R * Math.cos(rad);
      const sc = 1 + 0.16 * clamp(1 - Math.abs(a) / 38, 0, 1) * clamp(Math.abs(rot) / 38, 0, 1);
      const o = DISC.opts[k];
      o.style.transform = `translate(${x}px, ${y - 12}px) scale(${sc})`;
      o.style.opacity = String(clamp(1 - (Math.abs(a) - 40) / 24, 0, 1));
      o.classList.toggle("centered", Math.abs(a) < 6);
    });
  }
  function settleDisc(target, v = 0, done) {
    if (DISC.qAnim) DISC.qAnim.stop();
    if (target === 1 && DISC.q < 0.5) call("sound", "unfold");
    DISC.qAnim = spring(DISC.q, target, { k: target ? 150 : 220, c: target ? 15 : 26, v, onUpdate: (x) => { DISC.q = x; renderDisc(); }, onDone: done });
  }
  function snapRot(target, v = 0) {
    if (DISC.rotAnim) DISC.rotAnim.stop();
    if (target !== DISC.rot) call("sound", "tick");
    DISC.rotAnim = spring(DISC.rot, target, { k: 160, c: 17, v, onUpdate: (x) => { DISC.rot = x; renderDial(); } });
  }
  function tuckDisc(next) {
    if (DISC.busy) return;
    DISC.busy = true;
    call("sound", "tap");
    settleDisc(0, 0, () => { DISC.wrap = null; next ? next() : go("home", "fade"); });
  }
  function bindDisc(wrap) {
    let d = null;
    wrap.addEventListener("pointerdown", (e) => {
      e.stopPropagation();
      if (DISC.busy) return;
      wrap.setPointerCapture(e.pointerId);
      if (DISC.rotAnim) DISC.rotAnim.stop();
      const p = pt(e);
      d = { x0: p.x, y0: p.y, x: p.x, y: p.y, r0: DISC.rot, t: performance.now(), vx: 0, vy: 0, axis: "", target: e.target.closest(".opt") };
    });
    wrap.addEventListener("pointermove", (e) => {
      if (!d) return;
      const p = pt(e), now = performance.now(), dt = Math.max(1, now - d.t);
      d.vx = d.vx * 0.6 + ((p.x - d.x) / dt) * 0.4; d.vy = d.vy * 0.6 + ((p.y - d.y) / dt) * 0.4;
      d.x = p.x; d.y = p.y; d.t = now;
      const dx = p.x - d.x0, dy = p.y - d.y0;
      if (!d.axis && Math.hypot(dx, dy) > 6) d.axis = Math.abs(dy) > Math.abs(dx) && dy > 0 ? "y" : "x";
      if (d.axis === "x") {
        let r = d.r0 + dx * 0.2;
        if (r > 44) r = 44 + (r - 44) * 0.3; if (r < -44) r = -44 + (r + 44) * 0.3;
        DISC.rot = r; renderDial();
      } else if (d.axis === "y") {
        if (DISC.qAnim) DISC.qAnim.stop();
        DISC.q = clamp(1 - dy / DISC_RANGE, 0, 1); renderDisc();
      }
    });
    const end = (e) => {
      if (!d) return;
      const cur = d; d = null;
      if (cur.axis === "y") {
        if (DISC.q < 0.75 || cur.vy > 0.5) tuckDisc(); else settleDisc(1, -cur.vy * 1000 / DISC_RANGE);
        return;
      }
      if (cur.axis === "x") {
        const proj = DISC.rot + cur.vx * 0.2 * 60;
        snapRot(DISC_SNAPS.reduce((b, s) => (Math.abs(s - proj) < Math.abs(b - proj) ? s : b), DISC_SNAPS[0]), cur.vx * 0.2 * 1000);
        return;
      }
      const x = pt(e).x, rot = DISC.rot;
      const centered = Math.abs(rot - 38) < 4 ? "import" : Math.abs(rot + 38) < 4 ? "create" : null;
      if (cur.target) {
        const k = cur.target.dataset.opt;
        if (k === centered) chooseEntry(k); else snapRot(k === "import" ? 38 : -38);
      } else if (centered && x > 110 && x < 292) chooseEntry(centered);
      else if (x < 201) snapRot(centered === "create" ? 0 : 38);
      else snapRot(centered === "import" ? 0 : -38);
    };
    wrap.addEventListener("pointerup", end);
    wrap.addEventListener("pointercancel", end);
    wrap.addEventListener("click", (e) => e.stopPropagation());
  }
  function chooseEntry(k) {
    if (k === "import") tuckDisc(() => go("spaces", "fade"));
    else { resetWorkingAlbum(); S.source = "create"; tuckDisc(() => { S.base = "home"; go("template"); }); }
  }

  /* ================= 信封滚轮（真正读取每个空间的上传照片） ================= */

  const PRESET_LETTERS = [
    ["给 外婆", "老房子 · 一九九八年春", "关于院子里的花", SAGE], ["给 阿杰", "篮球场 · 二〇〇〇年夏", "那年夏天的风扇", MUS],
    ["给 小时候的自己", "课桌抽屉 · 二〇〇一年", "等你长大了再拆", TER], ["给 妈妈", "老房子 · 二〇〇三年夏", "四年以后", SAGE],
    ["给 小满", "楼下小卖部 · 二〇〇一年", "搬家以后", MUS], ["给 爸爸", "单位宿舍 · 二〇〇二年冬", "谢谢你，认真地", TER],
    ["给 阿明", "学校后门 · 二〇〇四年", "借你的那盘磁带", SAGE], ["给 小芳", "三年二班 · 二〇〇二年", "三八线", MUS],
    ["给 外公", "巷子口 · 一九九七年", "收音机里的戏", TER], ["给 表姐", "外婆家阁楼 · 一九九九年", "那本没还的书", SAGE],
    ["给 同桌", "靠窗那排 · 二〇〇三年", "毕业那天没说的", MUS], ["给 小时候的我", "老房子 · 一九九六年", "别怕打针", TER]
  ].map(([to, addr, subj, stamp]) => ({ to, addr, subj, stamp, isCustom: false, media: [] }));
  const PRESET_NAMES = new Set(PRESET_LETTERS.map((l) => l.to));
  const ROOM_PHOTOS = [["photo_1", "书桌 · 下午四点的太阳"], ["photo_4", "收拾过一次，又乱了"], ["photo_5", "床边 · 那把只会一个和弦的吉他"], ["photo_6", "墙上的地图"]]
    .map(([f, name]) => ({ url: `assets/space_photos/${f}.jpg`, name }));
  let sharedMedia = [];

  const WHEEL = { p: 3, mode: 0, straight: true, letters: PRESET_LETTERS, items: [], anim: null, modeAnim: 0 };
  const KD = [-4, -3, -2, -1, 0, 1, 2, 3, 4, 5];
  const KY = [64, 120, 176, 232, 298, 534, 592, 650, 708, 766];
  const KH = [54, 54, 54, 54, 216, 54, 54, 54, 54, 54];
  const KO = [0, 0.55, 0.85, 1, 1, 1, 0.9, 0.75, 0.5, 0];
  function key(arr, d) {
    if (d <= KD[0]) return arr === KY ? KY[0] - (KD[0] - d) * 56 : arr[0];
    if (d >= KD[KD.length - 1]) return arr === KY ? KY[KY.length - 1] + (d - KD[KD.length - 1]) * 58 : arr[arr.length - 1];
    const i = Math.floor(d) - KD[0], t = d - Math.floor(d);
    return lerp(arr[i], arr[i + 1], t);
  }
  function spaceLetters() {
    const shared = window.JRLX && window.JRLX.embedded && window.JRLX.state && Array.isArray(window.JRLX.state.letters) ? window.JRLX.state.letters : [];
    if (!shared.length) return PRESET_LETTERS;
    return shared.map((l, i) => {
      const preset = PRESET_LETTERS.find((p) => p.to === l.to && !l.isCustom);
      const imgs = Array.isArray(l.media)
        ? l.media.filter((m) => m && m.url && String(m.type || "image/").startsWith("image/")).map((m) => ({ url: m.url, name: m.name || "空间照片" }))
        : [];
      return {
        id: l.id || "",
        to: l.to,
        addr: l.addr || "",
        subj: l.subj || "",
        isCustom: Boolean(l.isCustom || l.id || !PRESET_NAMES.has(l.to)),
        media: imgs,
        stamp: preset ? preset.stamp : [SAGE, MUS, TER][i % 3]
      };
    });
  }
  function spacePhotosInfo(l) {
    if (l.media && l.media.length) return { list: l.media, own: true };
    if (l.isCustom && sharedMedia.length && !l.id) return { list: sharedMedia, own: true };
    return { list: ROOM_PHOTOS, own: false };
  }
  function letterHTML(l) {
    const year = ((l.addr.split("·")[1] || "").trim().match(/^[^年]+/) || [""])[0];
    const info = spacePhotosInfo(l);
    const hintText = info.own
      ? `轻点选这个空间 · ${info.list.length} 张空间照片`
      : l.isCustom
        ? "轻点选这个空间 · 暂无上传照，将用房间记忆图"
        : `轻点选这个空间 · ${info.list.length} 张记忆照片`;
    return `
      <div class="tilt is-front">
        <div class="tf"><div class="t-zip">${"<i></i>".repeat(6)}</div><div class="t-name">${l.to}</div><div class="t-stamp" style="background:${l.stamp}"></div></div>
        <div class="tb"><div class="t-line"></div><div class="t-sub">${l.subj}</div></div>
      </div>
      <div class="flat"><div class="card"><div class="face front">
        <div class="emboss"></div><div class="zip">${[..."528000"].map((c) => `<i>${c}</i>`).join("")}</div>
        <div class="stamp"><div class="sf" style="background:${l.stamp}"></div><img src="../../assets/fig/stamp_plant.svg" alt=""><em>8分</em></div>
        <img class="postmark" src="../../assets/fig/postmark.svg" alt="">
        <div class="to">${l.to}</div><div class="addr">${l.addr}</div><div class="rule"></div><div class="from">${year ? `寄自 · ${year}` : ""}</div>
        <div class="pick-hint">${hintText}</div>
      </div></div></div>`;
  }
  function buildWheel() {
    WHEEL.letters = spaceLetters();
    WHEEL.p = clamp(Math.round(WHEEL.p), 0, WHEEL.letters.length - 1);
    WHEEL.mode = WHEEL.straight ? 0 : 1;
    const wheel = el("div", "wheel", V.ui);
    WHEEL.items = WHEEL.letters.map((l, i) => {
      const item = el("div", "item", wheel);
      item.dataset.i = String(i); item.innerHTML = letterHTML(l);
      return { el: item, tilt: item.querySelector(".tilt"), flat: item.querySelector(".flat") };
    });
    renderWheel();
    bindWheel(wheel);
  }
  function renderWheel() {
    const m = WHEEL.mode;
    WHEEL.items.forEach((it, i) => {
      const d = i - WHEEL.p;
      const y = lerp(key(KY, d), 403 + d * 57, m), h = lerp(key(KH, d), 54, m);
      const yB = 403 + d * 57, oB = clamp((yB - 70) / 60, 0, 1) * clamp((790 - yB) / 60, 0, 1);
      const o = lerp(key(KO, d), oB, m), f = clamp((h - 54) / 162, 0, 1);
      Object.assign(it.el.style, { top: px(y), height: px(h), opacity: String(o), zIndex: String(100 - Math.round(Math.abs(d) * 10)), visibility: o < 0.01 ? "hidden" : "visible" });
      const flatO = smooth(0.22, 0.62, f);
      it.flat.style.opacity = String(flatO);
      it.flat.style.visibility = flatO < 0.01 ? "hidden" : "visible";
      it.flat.style.transform = `perspective(800px) rotateX(${Math.acos(clamp(h / 216, 0.25, 1)) * 180 / Math.PI * (d < 0 ? -1 : 1)}deg)`;
      it.tilt.style.opacity = String(1 - smooth(0.12, 0.5, f));
      it.tilt.classList.toggle("is-front", d <= 0.001); it.tilt.classList.toggle("is-back", d > 0.001);
      it.el.classList.toggle("center", Math.abs(d) < 0.02 && m < 0.02);
    });
  }
  function scrollWheel(target, v = 0) {
    if (WHEEL.anim) WHEEL.anim.stop();
    target = clamp(Math.round(target), 0, WHEEL.items.length - 1);
    let last = Math.round(WHEEL.p);
    WHEEL.anim = spring(WHEEL.p, target, { k: 120, c: 19, v, onUpdate: (x) => { WHEEL.p = x; const r = Math.round(x); if (r !== last) { last = r; call("sound", "tick"); } renderWheel(); } });
  }
  function setStraighten(on) {
    WHEEL.straight = on;
    const btn = stageEl.querySelector(".view:not(.leaving) .straighten");
    if (btn) btn.setAttribute("aria-pressed", String(on));
    const from = WHEEL.mode, to = on ? 0 : 1, t0 = performance.now(), token = ++WHEEL.modeAnim;
    const step = (now) => {
      if (token !== WHEEL.modeAnim) return;
      const t = clamp((now - t0) / 460, 0, 1), e = 1 - Math.pow(1 - t, 3);
      WHEEL.mode = lerp(from, to, e); renderWheel();
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  function bindWheel(wheel) {
    let wd = null;
    wheel.addEventListener("pointerdown", (e) => {
      wheel.setPointerCapture(e.pointerId);
      if (WHEEL.anim) WHEEL.anim.stop();
      const p = pt(e);
      wd = { y0: p.y, p0: WHEEL.p, y: p.y, t: performance.now(), v: 0, moved: false, target: e.target };
    });
    wheel.addEventListener("pointermove", (e) => {
      if (!wd) return;
      const p = pt(e), now = performance.now();
      wd.v = wd.v * 0.6 + ((p.y - wd.y) / Math.max(1, now - wd.t)) * 0.4; wd.y = p.y; wd.t = now;
      if (Math.abs(p.y - wd.y0) > 6) wd.moved = true;
      if (!wd.moved) return;
      let np = wd.p0 - (p.y - wd.y0) / 64;
      const max = WHEEL.items.length - 1;
      if (np < 0) np *= 0.3; if (np > max) np = max + (np - max) * 0.3;
      const r0 = Math.round(WHEEL.p); WHEEL.p = np; if (Math.round(np) !== r0) call("sound", "tick");
      renderWheel();
    });
    const end = () => {
      if (!wd) return;
      const w = wd; wd = null;
      if (!w.moved) { tapWheel(w.target); return; }
      const v = -w.v * 1000 / 64;
      scrollWheel(WHEEL.p + v * 0.28, v);
    };
    wheel.addEventListener("pointerup", end);
    wheel.addEventListener("pointercancel", () => { wd = null; scrollWheel(WHEEL.p); });
    wheel.addEventListener("wheel", (e) => { e.preventDefault(); scrollWheel(Math.round(WHEEL.p) + Math.sign(e.deltaY)); }, { passive: false });
  }
  function tapWheel(target) {
    const itEl = target.closest && target.closest(".item");
    if (!itEl) return;
    const i = Number(itEl.dataset.i), center = Math.round(WHEEL.p);
    if (i !== center || WHEEL.mode > 0.5) { if (WHEEL.mode > 0.5) setStraighten(true); scrollWheel(i); return; }
    pickSpace();
  }
  function pickSpace() {
    if (WHEEL.mode > 0.5) { setStraighten(true); return; }
    const i = Math.round(WHEEL.p), l = WHEEL.letters[i], it = WHEEL.items[i];
    if (!l || !it || pickSpace.busy) return;
    pickSpace.busy = true;
    call("sound", "flip");
    it.flat.querySelector(".card").animate([{ transform: "none" }, { transform: "translateY(-14px) scale(1.035)", offset: 0.45 }, { transform: "translateY(-6px) scale(1.02)" }],
      { duration: 380, easing: "cubic-bezier(.2,.8,.2,1)", fill: "forwards" });
    setTimeout(() => {
      pickSpace.busy = false;
      resetWorkingAlbum();
      const info = spacePhotosInfo(l);
      S.source = "import"; S.space = l.to; S.photos = info.list.slice();
      S.template = 0;
      toast(info.own
        ? `已带上「${l.to}」的 ${S.photos.length} 张空间照片，选个模板吧`
        : l.isCustom
          ? `「${l.to}」暂无上传照，先带上房间里的 ${S.photos.length} 张记忆图`
          : `已带上「${l.to}」的 ${S.photos.length} 张记忆照片，选个模板吧`);
      go("template");
    }, 360);
  }

  /* ================= 模板轮播 ================= */

  const CARD_STEP = 287, CARD_X = 20;
  const TPL = { pos: 0, anim: null, track: null, dots: [] };
  function buildCarousel() {
    TPL.pos = S.template;
    const area = place(el("div", "tpl-area", V.ui), 0, 520, 402, 240);
    const track = el("div", "tpl-track", area);
    TEMPLATES.forEach((name, i) => {
      const card = el("img", "tpl-card", track);
      card.src = IMG(`template_card_${i + 1}`); card.alt = name; card.draggable = false;
      card.style.left = px(CARD_X + i * CARD_STEP);
    });
    TPL.track = track;
    TPL.dots = TEMPLATES.map((name, i) => {
      const d = el("button", "tpl-dot", V.ui);
      d.type = "button"; d.setAttribute("aria-label", `第 ${i + 1} 套：${name}`);
      d.addEventListener("click", (e) => { e.stopPropagation(); snapTemplate(i); });
      return d;
    });
    renderCarousel();
    let d = null;
    area.addEventListener("pointerdown", (e) => {
      area.setPointerCapture(e.pointerId);
      if (TPL.anim) TPL.anim.stop();
      const p = pt(e);
      d = { x0: p.x, x: p.x, p0: TPL.pos, t: performance.now(), v: 0, moved: false };
    });
    area.addEventListener("pointermove", (e) => {
      if (!d) return;
      const p = pt(e), now = performance.now();
      d.v = d.v * 0.6 + ((p.x - d.x) / Math.max(1, now - d.t)) * 0.4; d.x = p.x; d.t = now;
      if (Math.abs(p.x - d.x0) > 5) d.moved = true;
      if (!d.moved) return;
      let np = d.p0 - (p.x - d.x0) / CARD_STEP;
      const max = TEMPLATES.length - 1;
      if (np < 0) np *= 0.3; if (np > max) np = max + (np - max) * 0.3;
      TPL.pos = np; renderCarousel();
    });
    const end = (e) => {
      if (!d) return;
      const cur = d; d = null;
      if (!cur.moved) {
        const x = pt(e).x;
        if (x > 335) snapTemplate(Math.round(TPL.pos) + 1); else if (x < 67) snapTemplate(Math.round(TPL.pos) - 1);
        return;
      }
      const v = -cur.v * 1000 / CARD_STEP;
      snapTemplate(Math.round(TPL.pos + v * 0.18), v);
    };
    area.addEventListener("pointerup", end);
    area.addEventListener("pointercancel", () => { d = null; snapTemplate(Math.round(TPL.pos)); });
  }
  function renderCarousel() {
    if (!TPL.track) return;
    TPL.track.style.transform = `translate3d(${-TPL.pos * CARD_STEP}px, 0, 0)`;
    const ws = TPL.dots.map((_, i) => 8 + 29 * clamp(1 - Math.abs(TPL.pos - i), 0, 1));
    let x = 201 - (ws.reduce((a, b) => a + b, 0) + 5 * (ws.length - 1)) / 2;
    TPL.dots.forEach((dot, i) => {
      const t = clamp(1 - Math.abs(TPL.pos - i), 0, 1), g = Math.round(178 - (178 - 118) * t);
      Object.assign(dot.style, { left: px(x), width: px(ws[i]), background: `rgb(${g},${g},${g})` });
      x += ws[i] + 5;
    });
    const card = stageEl.querySelector(".view:not(.leaving) .sheet-card");
    if (card) card.dataset.templateName = TEMPLATES[clamp(Math.round(TPL.pos), 0, TEMPLATES.length - 1)];
  }
  function snapTemplate(target, v = 0) {
    if (TPL.anim) TPL.anim.stop();
    target = clamp(target, 0, TEMPLATES.length - 1);
    if (target !== S.template) call("sound", "tick");
    S.template = target; save();
    TPL.anim = spring(TPL.pos, target, { k: 170, c: 22, v, onUpdate: (x) => { TPL.pos = x; renderCarousel(); } });
  }

  /* ================= 编辑页：跨页滑动 + 可拖动/缩放/删除贴纸 ================= */

  const ED = { slide: null, anim: null, track: null };
  const ED_SLIDE_RIGHT = ED_PAGE.right - (ED_PAGE.left + ED_PAGE.w);
  const edTarget = () => (S.page % 2 ? ED_SLIDE_RIGHT : 0);

  function mountInteractiveStickers(pgEl, page) {
    page.stickers.forEach((st, stIdx) => {
      const url = stickerURL(st);
      if (!url) return;
      const sc = st.scale || 1, size = 58 * sc;
      const item = el("div", "sticker-item" + (S.selectedSticker === stIdx ? " sel" : ""), pgEl);
      Object.assign(item.style, { left: px(st.x * ED_PAGE.w), top: px(st.y * ED_PAGE.h), width: px(size), height: px(size) });
      const img = el("img", "", item); img.src = url; img.alt = "";

      if (S.selectedSticker === stIdx) {
        const del = el("button", "sticker-ctl del", item);
        del.type = "button"; del.textContent = "×"; del.setAttribute("aria-label", "删除贴纸");
        del.addEventListener("pointerdown", (e) => e.stopPropagation());
        del.addEventListener("click", (e) => {
          e.stopPropagation();
          snapshot();
          page.stickers.splice(stIdx, 1);
          S.selectedSticker = -1;
          call("sound", "tap");
          render("none"); save();
          toast("已移除贴纸");
        });

        const minus = el("button", "sticker-ctl minus", item);
        minus.type = "button"; minus.textContent = "−"; minus.setAttribute("aria-label", "缩小贴纸");
        minus.addEventListener("pointerdown", (e) => e.stopPropagation());
        minus.addEventListener("click", (e) => {
          e.stopPropagation();
          snapshot();
          st.scale = clamp((st.scale || 1) - 0.2, 0.5, 2.4);
          call("sound", "tick");
          render("none"); save();
        });

        const plus = el("button", "sticker-ctl plus", item);
        plus.type = "button"; plus.textContent = "+"; plus.setAttribute("aria-label", "放大贴纸");
        plus.addEventListener("pointerdown", (e) => e.stopPropagation());
        plus.addEventListener("click", (e) => {
          e.stopPropagation();
          snapshot();
          st.scale = clamp((st.scale || 1) + 0.2, 0.5, 2.4);
          call("sound", "tick");
          render("none"); save();
        });
      }

      let sd = null;
      item.addEventListener("pointerdown", (e) => {
        if (e.target.closest(".sticker-ctl")) return;
        e.stopPropagation();
        item.setPointerCapture(e.pointerId);
        const p = pt(e);
        sd = { x0: p.x, y0: p.y, ox: st.x, oy: st.y, moved: false, snapped: false };
      });
      item.addEventListener("pointermove", (e) => {
        if (!sd) return;
        e.stopPropagation();
        const p = pt(e), dx = p.x - sd.x0, dy = p.y - sd.y0;
        if (!sd.moved && Math.hypot(dx, dy) > 4) {
          sd.moved = true;
          if (!sd.snapped) { snapshot(); sd.snapped = true; }
          S.selectedSticker = stIdx;
          item.classList.add("sel");
        }
        if (!sd.moved) return;
        st.x = clamp(sd.ox + dx / ED_PAGE.w, 0.08, 0.92);
        st.y = clamp(sd.oy + dy / ED_PAGE.h, 0.08, 0.92);
        item.style.left = px(st.x * ED_PAGE.w);
        item.style.top = px(st.y * ED_PAGE.h);
      });
      const finishStickerDrag = (e) => {
        if (!sd) return;
        e.stopPropagation();
        const cur = sd; sd = null;
        if (cur.moved) { save(); render("none"); }
        else {
          S.selectedSticker = S.selectedSticker === stIdx ? -1 : stIdx;
          call("sound", "tap");
          render("none");
        }
      };
      item.addEventListener("pointerup", finishStickerDrag);
      item.addEventListener("pointercancel", finishStickerDrag);
    });
  }

  function buildEditorSpread() {
    const pair = S.page - (S.page % 2);
    const vp = place(el("div", "ed-viewport", V.ui), 0, ED_PAGE.y - 20, 402, ED_PAGE.h + 40);
    const track = el("div", "ed-track", vp);
    [0, 1].forEach((side) => {
      const idx = pair + side;
      const pg = place(el("div", `ed-page ${side ? "right" : "left"}`, track), ED_PAGE.left + side * ED_PAGE.w, 20, ED_PAGE.w, ED_PAGE.h);
      pg.dataset.page = String(idx);
      const isActive = idx === S.page;
      const pageObj = S.pages[idx] || blankPage();
      drawPage(pg, [0, 0, ED_PAGE.w, ED_PAGE.h], pageObj, { placeholder: true, interactiveStickers: isActive });
      if (isActive) mountInteractiveStickers(pg, pageObj);
      el("span", "page-no", pg).textContent = String(idx + 1);
    });
    ED.track = track;
    const target = edTarget(), from = ED.slide == null ? target : ED.slide;
    ED.slide = from; track.style.transform = `translate3d(${from}px, 0, 0)`;
    if (from !== target) slideEditor(target);

    let d = null;
    vp.addEventListener("pointerdown", (e) => {
      if (e.target.closest(".sticker-item")) return;
      vp.setPointerCapture(e.pointerId);
      if (ED.anim) ED.anim.stop();
      const p = pt(e);
      d = { x0: p.x, x: p.x, s0: ED.slide, t: performance.now(), v: 0, moved: false, target: e.target };
    });
    vp.addEventListener("pointermove", (e) => {
      if (!d) return;
      const p = pt(e), now = performance.now();
      d.v = d.v * 0.6 + ((p.x - d.x) / Math.max(1, now - d.t)) * 0.4; d.x = p.x; d.t = now;
      if (Math.abs(p.x - d.x0) > 6) d.moved = true;
      if (!d.moved) return;
      let s = d.s0 + (p.x - d.x0);
      if (s > 0) s *= 0.3; if (s < ED_SLIDE_RIGHT) s = ED_SLIDE_RIGHT + (s - ED_SLIDE_RIGHT) * 0.3;
      ED.slide = s; ED.track.style.transform = `translate3d(${s}px, 0, 0)`;
    });
    const end = () => {
      if (!d) return;
      const cur = d; d = null;
      let side;
      if (cur.moved) side = ED.slide + cur.v * 140 < ED_SLIDE_RIGHT / 2 ? 1 : 0;
      else {
        if (S.selectedSticker >= 0) { S.selectedSticker = -1; render("none"); return; }
        const pg = cur.target.closest && cur.target.closest(".ed-page");
        if (!pg) return;
        const idx = Number(pg.dataset.page);
        if (idx === S.page) { go("materials"); return; }
        side = idx % 2;
      }
      const next = pair + side;
      if (next !== S.page) { S.page = next; S.selectedSticker = -1; call("sound", "flip"); save(); render("none"); return; }
      slideEditor(edTarget(), cur.moved ? cur.v * 1000 : 0);
    };
    vp.addEventListener("pointerup", end);
    vp.addEventListener("pointercancel", () => { d = null; slideEditor(edTarget()); });
  }
  function slideEditor(target, v = 0) {
    if (ED.anim) ED.anim.stop();
    ED.anim = spring(ED.slide, target, { k: 150, c: 21, v, eps: 0.05, onUpdate: (x) => { ED.slide = x; if (ED.track) ED.track.style.transform = `translate3d(${x}px, 0, 0)`; } });
  }
  function openPage(idx) {
    S.page = clamp(idx, 0, S.pages.length - 1);
    S.selectedSticker = -1;
    ED.slide = null;
    go("editor", "page-zoom");
  }

  /* ================= 总览下方缩略图条 ================= */

  const TH = { scroll: 0, anim: null, track: null, view: null, max: 0 };
  const TH_VIEW_W = 266, TH_COVER_W = 40, TH_SPREAD_W = 72, TH_GAP = 12;
  function buildThumbStrip() {
    const box = place(el("div", "strip", V.ui), 28, 754, 346, 87);
    const vp = place(el("div", "strip-view", box), 12, 0, TH_VIEW_W, 87);
    const track = el("div", "strip-track", vp);
    const cover = place(el("button", "thumb cover", track), 0, 21, TH_COVER_W, 45);
    cover.type = "button"; cover.dataset.act = "close-book"; cover.setAttribute("aria-label", "封面（合上相册）");
    bookNode("thumb", S, cover);
    const n = spreadsCount();
    let x = TH_COVER_W + TH_GAP;
    for (let k = 1; k <= n; k++) {
      const t = place(el("button", `thumb spread${k === S.spread ? " on" : ""}`, track), x, 18, TH_SPREAD_W, 51);
      t.type = "button"; t.dataset.act = "goto-spread"; t.dataset.n = String(k); t.setAttribute("aria-label", `第 ${k} 个跨页`);
      [0, 1].forEach((side) => {
        const pg = place(el("i", "thumb-page", t), side * 36, 0, 36, 51);
        drawPage(pg, [0, 0, 36, 51], S.pages[2 * (k - 1) + side] || blankPage(), { tiny: true });
      });
      x += TH_SPREAD_W + TH_GAP;
    }
    const total = x - TH_GAP + 2;
    track.style.width = px(total);
    const add = place(el("button", "strip-add", box), 298, 27, 34, 34);
    add.type = "button"; add.dataset.act = "add-spread"; add.setAttribute("aria-label", "添加一页"); add.textContent = "+";
    Object.assign(TH, { track, view: vp, max: Math.max(0, total - TH_VIEW_W) });
    const ax = TH_COVER_W + TH_GAP + (S.spread - 1) * (TH_SPREAD_W + TH_GAP);
    let want = clamp(TH.scroll, 0, TH.max);
    if (ax < want) want = ax - 6; else if (ax + TH_SPREAD_W > want + TH_VIEW_W) want = ax + TH_SPREAD_W - TH_VIEW_W + 6;
    want = clamp(want, 0, TH.max);
    renderStrip();
    if (want !== TH.scroll) scrollStrip(want);
    let d = null;
    vp.addEventListener("pointerdown", (e) => {
      if (TH.anim) TH.anim.stop();
      const p = pt(e);
      d = { x0: p.x, x: p.x, s0: TH.scroll, t: performance.now(), v: 0, moved: false };
    });
    vp.addEventListener("pointermove", (e) => {
      if (!d) return;
      const p = pt(e), now = performance.now();
      d.v = d.v * 0.6 + ((p.x - d.x) / Math.max(1, now - d.t)) * 0.4; d.x = p.x; d.t = now;
      if (!d.moved && Math.abs(p.x - d.x0) > 6) { d.moved = true; vp.setPointerCapture(e.pointerId); }
      if (!d.moved) return;
      let s = d.s0 - (p.x - d.x0);
      if (s < 0) s *= 0.3; if (s > TH.max) s = TH.max + (s - TH.max) * 0.3;
      TH.scroll = s; renderStrip();
    });
    const end = () => {
      if (!d) return;
      const cur = d; d = null;
      if (!cur.moved) return;
      swallowClick = true; setTimeout(() => { swallowClick = false; }, 0);
      scrollStrip(clamp(TH.scroll - cur.v * 220, 0, TH.max), -cur.v * 1000);
    };
    vp.addEventListener("pointerup", end);
    vp.addEventListener("pointercancel", end);
  }
  function renderStrip() {
    if (!TH.track) return;
    TH.track.style.transform = `translate3d(${-TH.scroll}px, 0, 0)`;
    TH.view.classList.toggle("fade-l", TH.scroll > 1);
    TH.view.classList.toggle("fade-r", TH.scroll < TH.max - 1);
  }
  function scrollStrip(target, v = 0) {
    if (TH.anim) TH.anim.stop();
    TH.anim = spring(TH.scroll, target, { k: 120, c: 20, v, eps: 0.05, onUpdate: (x) => { TH.scroll = x; renderStrip(); } });
  }

  /* ================= 书本 / 页面过渡动画 ================= */

  function flyLayer() { const f = document.createElement("div"); f.className = "fly"; stageEl.appendChild(f); return f; }
  const fromRect = (a, b, extra = "") => `translate(${a[0] - b[0]}px, ${a[1] - b[1]}px) scale(${a[2] / b[2]}, ${a[3] / b[3]}) ${extra}`;
  function editorPageNode(idx) {
    const side = idx % 2, r = [side ? ED_PAGE.right : ED_PAGE.left, ED_PAGE.y, ED_PAGE.w, ED_PAGE.h];
    const node = place(document.createElement("div"), ...r);
    node.className = `ed-page ${side ? "right" : "left"} fly-page`;
    drawPage(node, [0, 0, ED_PAGE.w, ED_PAGE.h], S.pages[idx] || blankPage(), { placeholder: true });
    return { node, r };
  }
  const previewPageRect = (idx) => (idx % 2 ? PAGE.preview.r2 : PAGE.preview.r);
  const currentShelfSlot = () => clamp(S.albumIndex - S.shelfPage * 9, 0, 8);

  const FLIGHTS = {
    "shelf-out"(old, view) {
      stageEl.appendChild(view);
      view.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, delay: 260, easing: "ease-out", fill: "backwards" });
      if (old) { old.animate([{ filter: "none", opacity: 1 }, { filter: "blur(8px) brightness(.9)", opacity: 0.2 }], { duration: 520, easing: "ease-in", fill: "forwards" }); setTimeout(() => old.remove(), 700); }
      const fly = flyLayer(), book = bookNode(BOOKS.big.r, S, fly);
      book.classList.add("flying");
      const a = shelfRect(currentShelfSlot()), b = BOOKS.big.r;
      book.animate([
        { transform: fromRect(a, b) },
        { transform: fromRect([a[0] - 6, a[1] - 14, a[2] * 1.1, a[3] * 1.1], b, "rotate(-3deg)"), offset: 0.22 },
        { transform: "translate(0, -10px) rotate(1deg)", offset: 0.82 },
        { transform: "none" }
      ], { duration: 760, easing: "cubic-bezier(.3,.7,.2,1)" }).finished.then(() => fly.remove());
      call("sound", "unfold");
    },
    "shelf-in"(old, view) {
      stageEl.insertBefore(view, old || null);
      view.animate([{ opacity: 0, filter: "blur(8px)" }, { opacity: 1, filter: "none" }], { duration: 520, easing: "ease-out" });
      const slot = currentShelfSlot();
      const target = view.querySelectorAll(".book")[slot];
      if (target) target.style.visibility = "hidden";
      if (old) { old.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 240, easing: "ease-in", fill: "forwards" }); setTimeout(() => old.remove(), 260); }
      const fly = flyLayer(), book = bookNode(BOOKS.big.r, S, fly);
      book.classList.add("flying");
      const a = BOOKS.big.r, b = shelfRect(slot);
      book.animate([
        { transform: fromRect(a, b), opacity: 0.4 },
        { transform: fromRect(a, b), opacity: 1, offset: 0.12 },
        { transform: fromRect([b[0] - 6, b[1] - 16, b[2] * 1.1, b[3] * 1.1], b, "rotate(-3deg)"), offset: 0.75 },
        { transform: "none" }
      ], { duration: 720, easing: "cubic-bezier(.3,.7,.2,1)" }).finished.then(() => { fly.remove(); if (target) target.style.visibility = ""; });
    },
    "book-open"(old, view) {
      stageEl.appendChild(view);
      view.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 360, delay: 160, easing: "ease-out", fill: "backwards" });
      if (old) setTimeout(() => old.remove(), 540);
      const fly = flyLayer(), book = bookNode(BOOKS.big.r, S, fly);
      book.classList.add("flying", "hinge");
      book.animate([
        { transform: "perspective(1300px) rotateY(0) scale(1)", opacity: 1, offset: 0 },
        { transform: "perspective(1300px) rotateY(-55deg) scale(1.02)", opacity: 1, offset: 0.38 },
        { transform: "perspective(1300px) translate(70px,16px) rotateY(-120deg) scale(.82,.86)", opacity: 0.5, offset: 0.74 },
        { transform: "perspective(1300px) translate(105px,22px) rotateY(-150deg) scale(.708,.797)", opacity: 0, offset: 1 }
      ], { duration: 640, easing: "cubic-bezier(.3,0,.2,1)" }).finished.then(() => fly.remove());
      call("sound", "flip");
    },
    "book-close"(old, view) {
      stageEl.appendChild(view);
      view.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, easing: "ease-out" });
      if (old) setTimeout(() => old.remove(), 320);
      const fly = flyLayer(), book = bookNode(BOOKS.big.r, S, fly);
      book.classList.add("flying", "hinge");
      book.animate([
        { transform: "perspective(1300px) translate(105px,22px) rotateY(-150deg) scale(.708,.797)", opacity: 0, offset: 0 },
        { transform: "perspective(1300px) translate(70px,16px) rotateY(-120deg) scale(.82,.86)", opacity: 0.5, offset: 0.3 },
        { transform: "perspective(1300px) rotateY(-55deg) scale(1.02)", opacity: 1, offset: 0.68 },
        { transform: "perspective(1300px) rotateY(0) scale(1)", opacity: 1, offset: 1 }
      ], { duration: 560, easing: "cubic-bezier(.4,0,.2,1)" }).finished.then(() => fly.remove());
      call("sound", "flip");
    },
    "page-zoom"(old, view) {
      stageEl.appendChild(view);
      view.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, delay: 300, easing: "ease-out", fill: "backwards" });
      if (old) setTimeout(() => old.remove(), 520);
      const fly = flyLayer(), { node, r } = editorPageNode(S.page);
      fly.appendChild(node);
      node.animate([{ transform: fromRect(previewPageRect(S.page), r) }, { transform: "none" }], { duration: 440, easing: "cubic-bezier(.2,.8,.2,1)" })
        .finished.then(() => fly.remove());
    },
    "page-unzoom"(old, view) {
      stageEl.appendChild(view);
      view.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: "ease-out" });
      if (old) setTimeout(() => old.remove(), 280);
      const fly = flyLayer(), { node, r } = editorPageNode(S.page);
      fly.appendChild(node);
      node.animate([{ transform: "none", opacity: 1 }, { transform: fromRect(previewPageRect(S.page), r), opacity: 1, offset: 0.85 }, { transform: fromRect(previewPageRect(S.page), r), opacity: 0 }],
        { duration: 440, easing: "cubic-bezier(.2,.8,.2,1)" }).finished.then(() => fly.remove());
    }
  };

  /* ================= 渲染与转场 ================= */

  let renderToken = 0;
  async function render(transition) {
    const token = ++renderToken;
    call("tabbar", S.stage === "home");
    const view = document.createElement("div");
    view.className = "view";
    V = { el: view, bg: "", shot: "", after: null };
    V.bgEl = document.createElement("div"); V.bgEl.className = "bg";
    V.img = document.createElement("img"); V.img.className = "shot"; V.img.alt = ""; V.img.draggable = false;
    V.deco = document.createElement("div"); V.deco.className = "deco";
    V.ui = document.createElement("div"); V.ui.className = "ui";
    maskHoles();
    (BUILD[S.stage] || BUILD.home)();
    if (!V.bg) V.bg = bgStyle();
    V.bgEl.style.background = V.bg; view.appendChild(V.bgEl);
    if (V.shot) { V.img.src = V.shot; view.append(V.img); }
    view.append(V.deco, V.ui);
    const built = V; V = null;
    await Promise.all(Array.from(view.querySelectorAll("img")).map((img) => (img.decode ? img.decode().catch(() => {}) : null)));
    if (token !== renderToken) return;
    mount(built, transition);
    if (built.after) built.after();
  }

  // 克隆面板动画层：保留代码绘制的按钮视觉但移除 data-act 与交互属性，确保动效丝滑且不干扰选择器
  function panelClone(source, sheet) {
    const fx = source.cloneNode(true);
    fx.className = "fx";
    fx.setAttribute("aria-hidden", "true");
    fx.querySelectorAll("[data-act], [data-opt]").forEach((n) => {
      n.removeAttribute("data-act");
      n.removeAttribute("data-opt");
      n.removeAttribute("aria-label");
    });
    fx.style.clipPath = `inset(${sheet.top}px 0 -40px 0)`;
    const pad = document.createElement("i");
    pad.className = "fx-pad"; pad.style.background = sheet.color;
    fx.appendChild(pad);
    return fx;
  }

  let sheetLeaving = "";
  function mount(built, transition) {
    stageEl.querySelectorAll(".fly").forEach((n) => n.remove());
    const olds = [...stageEl.querySelectorAll(".view:not(.leaving)")];
    const old = olds.shift();
    olds.forEach((n) => n.remove());
    stageEl.querySelectorAll(".fx:not(.dragging)").forEach((n) => n.remove());
    const view = built.el;
    const leave = (ms) => { if (!old) return; old.classList.add("leaving"); setTimeout(() => old.remove(), ms); };
    if (FLIGHTS[transition]) {
      if (old) old.classList.add("leaving");
      FLIGHTS[transition](old, view);
      return;
    }

    if (transition === "sheet-up") {
      const sheet = SHEETS[S.stage];
      const fx = panelClone(view, sheet);
      view.style.clipPath = `inset(0 0 ${874 - sheet.top}px 0)`;
      stageEl.append(view, fx);
      view.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: "ease-out" });
      const travel = 874 - sheet.top + 40;
      fx.animate([{ transform: `translateY(${travel}px)` }, { transform: "translateY(-14px)", offset: 0.72 }, { transform: "translateY(3px)", offset: 0.88 }, { transform: "none" }],
        { duration: 640, easing: "cubic-bezier(.22,.7,.3,1)" }).finished.then(() => { view.style.clipPath = ""; fx.remove(); });
      if (old) old.remove();
      return;
    }
    if (transition === "sheet-down" || transition === "drag-down") {
      const sheet = SHEETS[sheetLeaving] || { top: 420, color: "#fff" };
      stageEl.insertBefore(view, old || null);
      if (old) {
        old.style.clipPath = `inset(0 0 ${874 - sheet.top}px 0)`;
        old.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 300, easing: "ease-in" });
        leave(300);
      }
      const fx = transition === "drag-down" ? stageEl.querySelector(".fx.dragging") : old && panelClone(old, sheet);
      if (fx) {
        if (!fx.parentNode) stageEl.appendChild(fx);
        const from = new DOMMatrix(getComputedStyle(fx).transform).m42 || 0;
        fx.animate([{ transform: `translateY(${from}px)` }, { transform: `translateY(${874 - sheet.top + 60}px)` }], { duration: transition === "drag-down" ? 240 : 380, easing: "cubic-bezier(.5,0,.75,0)", fill: "forwards" })
          .finished.then(() => fx.remove());
      }
      return;
    }
    stageEl.appendChild(view);
    if (transition === "fade") {
      view.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, easing: "ease-out" });
      leave(300);
    } else if (old) old.remove();
  }

  /* ================= 导航 ================= */

  function go(stage, transition) {
    clearTimeout(go.binding);
    S.palette = "";
    S.matSearchOpen = false;
    if (stage !== "editor") S.selectedSticker = -1;
    const from = S.stage;
    if (isSheet(stage) && !isSheet(from)) S.base = from === "entry" ? "home" : from;
    S.stage = stage;
    const t = transition || (isSheet(stage) ? (isSheet(from) ? "fade" : "sheet-up") : "fade");
    if (stage !== "entry") call("sound", "tap");
    render(t); save();
    if (stage === "binding") go.binding = setTimeout(() => go("appearance", "fade"), 2000);
  }
  function closeSheet(transition) {
    if (!isSheet(S.stage)) return;
    sheetLeaving = S.stage;
    S.palette = "";
    S.matSearchOpen = false;
    S.stage = S.base || "home";
    call("sound", "tap");
    render(transition || "sheet-down"); save();
  }
  function back() {
    if (stageEl.querySelector(".flip-modal")) { closeFlipModal(); return; }
    if (S.matSearchOpen) { S.matSearchOpen = false; S.matQuery = ""; render("none"); return; }
    if (S.palette) { S.palette = ""; render("none"); return; }
    switch (S.stage) {
      case "entry": tuckDisc(); break;
      case "spaces": go("entry", "fade"); break;
      case "photos": go("template"); break;
      case "appearance":
        S.shelfPage = Math.floor(Math.max(0, S.albumIndex) / 9);
        save(); go("home", "shelf-in"); toast("已保存，放回书架了"); break;
      case "preview": go("appearance", "book-close"); break;
      case "editor": go("preview", "page-unzoom"); break;
      case "binding": case "home": break;
      default: if (isSheet(S.stage)) closeSheet();
    }
  }
  function turnPage(d) {
    const next = S.spread + d;
    if (next < 1 || next > spreadsCount()) { toast(next < 1 ? "已经是第一页" : "已经是最后一页"); return; }
    S.spread = next; call("sound", "flip"); render("fade");
  }

  /* ================= 撤销 / 重做 ================= */

  const snap = () => JSON.stringify(S.pages);
  function snapshot() { history.undo.push(snap()); if (history.undo.length > 30) history.undo.shift(); history.redo.length = 0; }
  function restore(from, to) {
    if (!from.length) { toast(from === history.undo ? "没有可以撤销的操作" : "没有可以重做的操作"); return; }
    to.push(snap());
    S.pages = JSON.parse(from.pop());
    S.selectedSticker = -1;
    render("none"); save();
  }

  /* ================= 贴纸抠图与异步缓存（保证导出与最近分类永不丢图） ================= */

  const stickerCache = new Map();
  const stickerPromises = new Map();
  function ensureStickerURL(s) {
    const key = `${s.tab}-${s.tile}`;
    if (stickerCache.get(key)) return Promise.resolve(stickerCache.get(key));
    if (stickerPromises.has(key)) return stickerPromises.get(key);
    const pr = new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement("canvas"), size = 60;
        c.width = c.height = size * 2;
        const g = c.getContext("2d");
        const tx = TILE_X[s.tile % 4] + 41 - size / 2, ty = TILE_Y[Math.floor(s.tile / 4)] + 40 - size / 2;
        g.drawImage(img, tx, ty, size, size, 0, 0, size * 2, size * 2);
        try {
          const d = g.getImageData(0, 0, c.width, c.height), p = d.data;
          const r0 = p[0], g0 = p[1], b0 = p[2];
          for (let i = 0; i < p.length; i += 4) {
            const diff = Math.abs(p[i] - r0) + Math.abs(p[i + 1] - g0) + Math.abs(p[i + 2] - b0);
            if (diff < 26) p[i + 3] = 0; else if (diff < 60) p[i + 3] = Math.round(255 * (diff - 26) / 34);
          }
          g.putImageData(d, 0, 0);
        } catch (e) {}
        const dataUrl = c.toDataURL("image/png");
        stickerCache.set(key, dataUrl);
        resolve(dataUrl);
      };
      img.onerror = () => resolve("");
      img.src = IMG(`materials_${s.tab}`);
    });
    stickerPromises.set(key, pr);
    return pr;
  }
  function stickerURL(s) {
    const key = `${s.tab}-${s.tile}`;
    if (stickerCache.has(key)) return stickerCache.get(key);
    stickerCache.set(key, "");
    ensureStickerURL(s).then((u) => { if (u) render("none"); });
    return "";
  }
  function recordRecentSticker(tab, tile) {
    S.recentStickers = [{ tab, tile }, ...S.recentStickers.filter((x) => !(x.tab === tab && x.tile === tile))].slice(0, 11);
    AlbumDB.set("recent_stickers", S.recentStickers);
  }

  /* ================= 图片压缩与 blob 转存（防爆配额 + 防刷新失效） ================= */

  function compressImageUrl(src, maxEdge = 1280) {
    return new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        try {
          const mw = img.naturalWidth || 1, mh = img.naturalHeight || 1;
          const scale = Math.min(1, maxEdge / Math.max(mw, mh));
          const c = document.createElement("canvas");
          c.width = Math.max(1, Math.round(mw * scale));
          c.height = Math.max(1, Math.round(mh * scale));
          const g = c.getContext("2d");
          g.fillStyle = "#ffffff";
          g.fillRect(0, 0, c.width, c.height);
          g.drawImage(img, 0, 0, c.width, c.height);
          resolve(c.toDataURL("image/jpeg", 0.85));
        } catch (e) { resolve(src); }
      };
      img.onerror = () => resolve(src);
      img.src = src;
    });
  }
  function readFile(file) {
    return new Promise((resolve) => {
      const objUrl = URL.createObjectURL(file);
      compressImageUrl(objUrl, 1280).then((dataUrl) => {
        URL.revokeObjectURL(objUrl);
        if (dataUrl && dataUrl.startsWith("data:")) {
          resolve({ url: dataUrl, name: file.name || "上传照片" });
        } else {
          const r = new FileReader();
          r.onload = () => resolve({ url: String(r.result), name: file.name || "上传照片" });
          r.onerror = () => resolve(null);
          r.readAsDataURL(file);
        }
      });
    });
  }
  async function persistBlobPhotos(list) {
    return Promise.all((list || []).map(async (p) => {
      if (p && typeof p.url === "string" && p.url.startsWith("blob:")) {
        return { ...p, url: await compressImageUrl(p.url, 1280) };
      }
      return p;
    }));
  }

  let pickPurpose = "photos";
  function choose(purpose) {
    pickPurpose = purpose;
    picker.value = "";
    picker.multiple = purpose === "photos";
    picker.click();
  }
  picker.addEventListener("change", async () => {
    const files = Array.from(picker.files || []).filter((f) => f.type.startsWith("image/"));
    const got = (await Promise.all(files.map(readFile))).filter(Boolean);
    if (!got.length) return;
    if (pickPurpose === "cover") {
      S.cover.photo = got[0].url;
      S.photos = dedupePhotos(S.photos.concat(got));
      toast("封面照片已换上");
    } else if (pickPurpose === "background") {
      S.bg = { ...S.bg, kind: "photo", photo: got[0].url };
      toast("背景已换成你的图片");
    } else {
      S.photos = dedupePhotos(S.photos.concat(got));
      if (S.made && S.stage !== "photos") {
        snapshot();
        if (!curPage().photo) {
          curPage().photo = got[0].url;
          let idx = S.page + 1;
          got.slice(1).forEach((p) => {
            while (idx < S.pages.length && S.pages[idx].photo) idx++;
            while (S.pages.length <= idx) S.pages.push(blankPage());
            S.pages[idx].photo = p.url; idx++;
          });
          if (S.pages.length % 2) S.pages.push(blankPage());
          toast(got.length === 1 ? "已放到当前页" : `已放入当前页等共 ${got.length} 张照片`);
        } else {
          // 当前页已有照片时：如果从「编辑(photoEdit)」添加，直接把第一张换到当前页更符合直觉；从「素材」导入则放下一个空页
          if (S.stage === "photoEdit") {
            curPage().photo = got[0].url;
            toast("已上传并换到当前页");
          } else {
            let idx = S.page + 1, firstPlaced = -1;
            got.forEach((p) => {
              while (idx < S.pages.length && S.pages[idx].photo) idx++;
              while (S.pages.length <= idx) S.pages.push(blankPage());
              if (firstPlaced < 0) firstPlaced = idx;
              S.pages[idx].photo = p.url; idx++;
            });
            if (S.pages.length % 2) S.pages.push(blankPage());
            toast(`已添加到第 ${firstPlaced + 1} 页（也可在「编辑」里切换）`);
          }
        }
      } else {
        toast(`已添加 ${got.length} 张照片`);
      }
    }
    render("none"); save();
  });

  /* ================= 高清导出系统（JPG 跨页 / JPG 单页 / 真实翻页动画视频 / PDF 含弹窗降级） ================= */

  const loadImage = (src) => new Promise((resolve, reject) => {
    const i = new Image();
    i.crossOrigin = "anonymous";
    i.onload = () => resolve(i);
    i.onerror = reject;
    i.src = src;
  });
  function drawCover(g, img, x, y, w, h) {
    const sr = img.naturalWidth / img.naturalHeight, dr = w / h;
    let sw = img.naturalWidth, sh = img.naturalHeight, sx = 0, sy = 0;
    if (sr > dr) { sw = sh * dr; sx = (img.naturalWidth - sw) / 2; } else { sh = sw / dr; sy = (img.naturalHeight - sh) / 2; }
    g.drawImage(img, sx, sy, sw, sh, x, y, w, h);
  }
  function wrapLines(g, text, maxW) {
    const lines = [];
    text.split("\n").forEach((para) => {
      let line = "";
      for (const ch of para) {
        if (g.measureText(line + ch).width > maxW && line) { lines.push(line); line = ch; }
        else line += ch;
      }
      lines.push(line);
    });
    return lines;
  }

  // 纯代码高分绘制单页（无白疤、等待所有贴纸抠图完成、完整还原模板装饰与缩放位置）
  async function paintPage(g, x, y, w, h, page, pageNo) {
    const k = w / 335, tpl = S.template || 0;
    const L = page && page.photo ? LAYOUT.photo : LAYOUT.plain;

    g.save();
    g.beginPath();
    g.rect(x, y, w, h);
    g.clip();

    g.fillStyle = pageBgColor(page, tpl);
    g.fillRect(x, y, w, h);

    if (tpl === 2) {
      const m = 12 * k;
      g.strokeStyle = "rgba(122, 158, 126, 0.42)";
      g.lineWidth = Math.max(1, 1.2 * k);
      g.strokeRect(x + m, y + m, w - m * 2, h - m * 2);
    }

    if (page && page.photo) {
      try {
        const img = await loadImage(page.photo);
        const r = L.photo, rx = x + r[0] * w, ry = y + r[1] * h, rw = r[2] * w, rh = r[3] * h;
        if (tpl === 1) {
          const pad = 6 * k;
          g.fillStyle = "#fffdf9";
          g.shadowColor = "rgba(42,23,8,.16)"; g.shadowBlur = 6 * k; g.shadowOffsetY = 2 * k;
          g.fillRect(rx - pad, ry - pad, rw + pad * 2, rh + pad * 2.8);
          g.shadowColor = "transparent";
        }
        g.save();
        if (page.cutout) {
          g.beginPath();
          g.ellipse(rx + rw / 2, ry + rh / 2, rw * 0.46, rh * 0.44, 0, 0, Math.PI * 2);
          g.clip();
        } else if (tpl === 2) {
          const rad = 12 * k;
          g.beginPath();
          g.roundRect(rx, ry, rw, rh, rad);
          g.clip();
        }
        drawCover(g, img, rx, ry, rw, rh);
        g.restore();

        if (page.strokeWidth) {
          g.strokeStyle = C.strokePalette[page.strokeColorIndex] || "#333";
          g.lineWidth = Math.max(1.5, STROKE_PX[page.strokeWidth] * k);
          if (page.cutout) {
            g.beginPath();
            g.ellipse(rx + rw / 2, ry + rh / 2, rw * 0.46, rh * 0.44, 0, 0, Math.PI * 2);
            g.stroke();
          } else {
            g.strokeRect(rx, ry, rw, rh);
          }
        }
        if (tpl === 0) {
          g.save();
          g.translate(rx + rw * 0.5, ry);
          g.rotate(-0.035);
          g.fillStyle = "rgba(234, 195, 92, 0.65)";
          g.fillRect(-rw * 0.16, -6 * k, rw * 0.32, 13 * k);
          g.restore();
        } else if (tpl === 1) {
          g.fillStyle = "rgba(210, 120, 56, 0.82)";
          g.font = `${9 * k}px "Share Tech Mono", monospace`;
          g.textAlign = "right"; g.textBaseline = "top";
          g.fillText("'09 · FILM", rx + rw, ry + rh + 2 * k);
        }
      } catch (e) {}
    }

    if (page && Array.isArray(page.stickers)) {
      for (const st of page.stickers) {
        const url = await ensureStickerURL(st);
        if (!url) continue;
        try {
          const simg = await loadImage(url);
          const size = 58 * k * (st.scale || 1);
          g.drawImage(simg, x + st.x * w - size / 2, y + st.y * h - size / 2, size, size);
        } catch (e) {}
      }
    }

    if (page && page.text && page.text.trim()) {
      const f = FONTS[S.text.font] || FONTS[0], fs = TEXT_SIZES[S.text.size] * k, r = L.text;
      g.font = `${S.text.italic ? "italic " : ""}${S.text.bold ? 700 : f.weight} ${fs}px ${f.css}`;
      g.fillStyle = C.textColors[S.text.color] || C.textColors[0];
      g.textBaseline = "middle";
      g.textAlign = S.text.align === 1 ? "center" : "left";
      const tx = S.text.align === 1 ? x + (r[0] + r[2] / 2) * w : x + (r[0] + 0.02) * w;
      const cy = y + (r[1] + r[3] / 2) * h;
      wrapLines(g, page.text, r[2] * w).forEach((line, i, all) => {
        g.fillText(line, tx, cy + (i - (all.length - 1) / 2) * fs * 1.35);
      });
    }

    if (pageNo) {
      g.fillStyle = "#b0aaa0";
      g.font = `${11 * k}px "Noto Sans SC", sans-serif`;
      g.textAlign = "center"; g.textBaseline = "bottom";
      g.fillText(String(pageNo), x + w / 2, y + h - 10 * k);
    }
    g.restore();
  }

  async function renderSinglePageCanvas(pageIdx, pageW = 672, pageH = 944) {
    const c = document.createElement("canvas");
    c.width = pageW; c.height = pageH;
    const g = c.getContext("2d");
    await paintPage(g, 0, 0, pageW, pageH, S.pages[pageIdx] || blankPage(), pageIdx + 1);
    return c;
  }

  async function renderSpreadCanvas(spread, pageW = 672, pageH = 944) {
    const c = document.createElement("canvas");
    c.width = pageW * 2; c.height = pageH;
    const g = c.getContext("2d");
    const L = 2 * (spread - 1);
    await paintPage(g, 0, 0, pageW, pageH, S.pages[L] || blankPage(), L + 1);
    await paintPage(g, pageW, 0, pageW, pageH, S.pages[L + 1] || blankPage(), L + 2);
    // 中缝书脊立体阴影
    const spine = g.createLinearGradient(pageW - 22, 0, pageW + 22, 0);
    spine.addColorStop(0, "rgba(42,23,8,0)");
    spine.addColorStop(0.46, "rgba(42,23,8,0.12)");
    spine.addColorStop(0.5, "rgba(42,23,8,0.22)");
    spine.addColorStop(0.54, "rgba(42,23,8,0.08)");
    spine.addColorStop(1, "rgba(42,23,8,0)");
    g.fillStyle = spine;
    g.fillRect(pageW - 22, 0, 44, pageH);
    return c;
  }

  async function renderCoverCanvas(w = 672, h = 472) {
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const g = c.getContext("2d");
    // 桌布背景
    g.fillStyle = "#b07a48";
    g.fillRect(0, 0, w, h);
    try {
      let bgSrc = IMG("bg_wood");
      if (S.bg.kind === "photo" && S.bg.photo) bgSrc = S.bg.photo;
      else if (S.bg.kind === "card") bgSrc = IMG(S.bg.index === 4 ? "bg_polka" : S.bg.index === 5 ? "bg_water" : C.bgCards[S.bg.index] || "bg_wood");
      if (S.bg.kind === "swatch") {
        g.fillStyle = S.bg.index === 6 && S.bg.custom ? S.bg.custom : (C.bgFill[S.bg.index] || "#83b4cf");
        g.fillRect(0, 0, w, h);
      } else {
        drawCover(g, await loadImage(bgSrc), 0, 0, w, h);
      }
    } catch (e) {}

    // 居中绘制合上的相册
    const bh = h * 0.82, bw = bh * 0.8, bx = (w - bw) / 2, by = (h - bh) / 2;
    g.save();
    g.shadowColor = "rgba(27,13,0,.38)"; g.shadowBlur = 24; g.shadowOffsetX = 4; g.shadowOffsetY = 12;
    try {
      const baseCover = await loadImage(IMG("book_cover"));
      const off = document.createElement("canvas");
      off.width = Math.round(bw); off.height = Math.round(bh);
      const og = off.getContext("2d");
      og.drawImage(baseCover, 0, 0, off.width, off.height);
      if (S.cover.color !== 0 && !(S.cover.color === 5 && !S.cover.custom)) {
        og.globalCompositeOperation = "source-atop";
        og.fillStyle = albumCoverColor(S);
        og.globalAlpha = 0.72;
        og.fillRect(0, 0, off.width, off.height);
      }
      g.drawImage(off, bx, by, bw, bh);
    } catch (e) {
      g.fillStyle = albumCoverColor(S);
      g.fillRect(bx, by, bw, bh);
    }
    g.restore();

    // 封面镂空照片
    try {
      const p = COVER_PHOTO[S.cover.pos ? 1 : 0];
      const rx = bx + p[0] * bw, ry = by + p[1] * bh, rw = p[2] * bw, rh = p[3] * bh;
      g.fillStyle = "#fffdf8";
      g.fillRect(rx - 3, ry - 3, rw + 6, rh + 6);
      drawCover(g, await loadImage(albumCoverPhotoURL(S)), rx, ry, rw, rh);
    } catch (e) {}
    return c;
  }

  function downloadBlob(blob, name, okMsg) {
    const url = URL.createObjectURL(blob), a = document.createElement("a");
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    toast(okMsg || `已开始下载 ${name}`);
  }
  function downloadCanvasJpg(canvas, name) {
    canvas.toBlob((blob) => {
      if (!blob) { toast("导出失败，请再试一次"); return; }
      downloadBlob(blob, name, "JPG 已开始下载");
    }, "image/jpeg", 0.92);
  }

  async function exportJpg(mode) {
    const spread = clamp(S.spread, 1, spreadsCount());
    try {
      if (mode === "page") {
        const pageIdx = S.base === "editor" ? S.page : 2 * (spread - 1);
        const c = await renderSinglePageCanvas(pageIdx);
        downloadCanvasJpg(c, `旧日来信-相册-第${pageIdx + 1}页.jpg`);
      } else {
        const c = await renderSpreadCanvas(spread);
        downloadCanvasJpg(c, `旧日来信-相册-跨页${spread}.jpg`);
      }
    } catch (e) {
      toast("导出失败，请稍后再试");
    }
  }

  async function exportPdf() {
    toast("正在生成整本 PDF…");
    const imgs = [];
    try {
      imgs.push((await renderCoverCanvas(1008, 708)).toDataURL("image/jpeg", 0.92));
      for (let n = 1; n <= spreadsCount(); n++) {
        imgs.push((await renderSpreadCanvas(n, 504, 708)).toDataURL("image/jpeg", 0.92));
      }
    } catch (e) {
      toast("页面生成失败，请稍后再试");
      return;
    }
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>旧日来信-纪念册</title><style>@page{size:297mm 210mm;margin:0}body{margin:0;background:#fff}img{display:block;width:100vw;height:auto;page-break-after:always}</style></head><body>${imgs.map((p) => `<img src="${p}">`).join("")}<script>onload=()=>setTimeout(()=>print(),300)<\/script></body></html>`;
    const win = window.open("", "_blank");
    if (win) {
      win.document.open(); win.document.write(html); win.document.close();
      return;
    }
    // 弹窗被拦截时的自动降级：用隐藏 iframe 直接唤起打印/另存 PDF
    const pf = document.createElement("iframe");
    pf.style.cssText = "position:fixed;left:-9999px;width:1px;height:1px;border:0;";
    document.body.appendChild(pf);
    pf.contentDocument.open(); pf.contentDocument.write(html); pf.contentDocument.close();
    setTimeout(() => { try { pf.contentWindow.focus(); pf.contentWindow.print(); } catch (e) {} }, 450);
    setTimeout(() => pf.remove(), 15000);
    toast("已唤起打印窗口，可选择「另存为 PDF」");
  }

  // 翻页动画预览 + 真实视频录制（支持 mp4 / webm）
  let flipAnimState = null;
  function closeFlipModal() {
    if (flipAnimState) {
      flipAnimState.stopped = true;
      cancelAnimationFrame(flipAnimState.raf);
      if (flipAnimState.recorder && flipAnimState.recorder.state === "recording") {
        try { flipAnimState.recorder.stop(); } catch (e) {}
      }
      flipAnimState = null;
    }
    stageEl.querySelectorAll(".flip-modal").forEach((n) => n.remove());
  }

  async function exportVideo() {
    closeFlipModal();
    const modal = document.createElement("div");
    modal.className = "flip-modal";
    modal.innerHTML = `
      <div class="flip-box">
        <div class="flip-head"><b>翻页动画预览</b><button type="button" class="sheet-x" style="position:static" aria-label="关闭">×</button></div>
        <canvas class="flip-canvas" width="672" height="472"></canvas>
        <div class="flip-status">正在渲染封面与全部跨页…</div>
        <div class="flip-btns">
          <button type="button" class="sbtn ghost" data-f="replay">重播</button>
          <button type="button" class="sbtn primary" data-f="dl" disabled style="opacity:.5">正在录制…</button>
        </div>
      </div>`;
    stageEl.appendChild(modal);

    const canvas = modal.querySelector("canvas"), g = canvas.getContext("2d");
    const statusEl = modal.querySelector(".flip-status");
    const dlBtn = modal.querySelector('[data-f="dl"]');
    const replayBtn = modal.querySelector('[data-f="replay"]');
    modal.querySelector(".sheet-x").addEventListener("click", closeFlipModal);

    const st = { stopped: false, raf: 0, recorder: null, blob: null, ext: "webm" };
    flipAnimState = st;

    // 准备所有帧素材：封面 + 每个跨页
    const frames = [];
    frames.push(await renderCoverCanvas(672, 472));
    for (let n = 1; n <= spreadsCount(); n++) {
      frames.push(await renderSpreadCanvas(n, 336, 472));
    }
    if (st.stopped) return;

    function drawFlipFrame(tMs) {
      const hold = 1000, turn = 650, seg = hold + turn;
      const total = frames.length * hold + Math.max(0, frames.length - 1) * turn;
      const t = Math.min(tMs, total);
      const idx = Math.min(frames.length - 1, Math.floor(t / seg));
      const local = t - idx * seg;
      g.clearRect(0, 0, 672, 472);
      g.drawImage(frames[idx], 0, 0, 672, 472);

      if (local > hold && idx < frames.length - 1) {
        const p = clamp((local - hold) / turn, 0, 1);
        const e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
        const next = frames[idx + 1];
        const foldX = 672 * (1 - e);
        // 右侧露出下一页
        g.save();
        g.beginPath(); g.rect(foldX, 0, 672 - foldX, 472); g.clip();
        g.drawImage(next, 0, 0, 672, 472);
        g.restore();
        // 翻页折痕投影
        const shadowW = 54;
        const grad = g.createLinearGradient(foldX - shadowW, 0, foldX + 18, 0);
        grad.addColorStop(0, "rgba(27,13,0,0)");
        grad.addColorStop(0.75, "rgba(27,13,0,0.36)");
        grad.addColorStop(1, "rgba(255,250,240,0.22)");
        g.fillStyle = grad;
        g.fillRect(foldX - shadowW, 0, shadowW + 18, 472);
      }
      return t >= total;
    }

    function playAndRecord(shouldRecord) {
      cancelAnimationFrame(st.raf);
      const chunks = [];
      let recorder = null;
      if (shouldRecord && typeof MediaRecorder !== "undefined" && canvas.captureStream) {
        const mime = ["video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm"]
          .find((m) => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m)) || "";
        st.ext = mime.includes("mp4") ? "mp4" : "webm";
        try {
          recorder = new MediaRecorder(canvas.captureStream(30), mime ? { mimeType: mime } : undefined);
          st.recorder = recorder;
          recorder.ondataavailable = (ev) => { if (ev.data && ev.data.size) chunks.push(ev.data); };
          recorder.onstop = () => {
            if (st.stopped) return;
            st.blob = new Blob(chunks, { type: mime || "video/webm" });
            dlBtn.disabled = false; dlBtn.style.opacity = "1";
            dlBtn.textContent = `下载动画 (.${st.ext.toUpperCase()})`;
            statusEl.textContent = `翻页动画已就绪（共 ${frames.length} 幕），可随时下载或重播`;
          };
          recorder.start();
          statusEl.textContent = "正在录制翻页动画…";
        } catch (e) { recorder = null; }
      }
      if (!recorder && shouldRecord) {
        statusEl.textContent = "已生成翻页预览（当前浏览器不支持直接录屏，可导出 JPG/PDF）";
        dlBtn.disabled = false; dlBtn.style.opacity = "1"; dlBtn.textContent = "导出首跨页 JPG";
      }
      const t0 = performance.now();
      const tick = (now) => {
        if (st.stopped) return;
        const done = drawFlipFrame(now - t0);
        if (!done) { st.raf = requestAnimationFrame(tick); }
        else if (recorder && recorder.state === "recording") {
          setTimeout(() => { try { recorder.stop(); } catch (e) {} }, 180);
        }
      };
      st.raf = requestAnimationFrame(tick);
    }

    replayBtn.addEventListener("click", () => { call("sound", "flip"); playAndRecord(false); });
    dlBtn.addEventListener("click", () => {
      if (st.blob) downloadBlob(st.blob, `旧日来信-翻页动画.${st.ext}`, `翻页动画 .${st.ext.toUpperCase()} 已开始下载`);
      else exportJpg("spread");
    });

    playAndRecord(true);
  }

  /* ================= 交互分发 ================= */

  function pt(e) {
    const r = screenEl.getBoundingClientRect(), k = r.width / 402;
    return { x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k };
  }

  function act(name, d) {
    const i = Number(d.i);
    switch (name) {
      case "back": back(); break;
      case "toggle-manage": S.managing = !S.managing; call("sound", "tap"); render("none"); break;
      case "delete-album":
        if (S.albums[i]) {
          S.albums.splice(i, 1);
          if (!S.albums.length) S.managing = false;
          S.shelfPage = clamp(S.shelfPage, 0, Math.max(0, Math.ceil(S.albums.length / 9) - 1));
          S.made = false; S.albumIndex = -1;
          save(); call("sound", "tap"); render("fade"); toast("已从书架移除这本相册");
        }
        break;
      case "shelf-page":
        S.shelfPage = clamp(S.shelfPage + Number(d.d), 0, Math.max(0, Math.ceil(S.albums.length / 9) - 1));
        call("sound", "flip"); render("fade"); break;
      case "resume":
        if (S.albums[i]) { loadAlbum(i); go("appearance", "shelf-out"); }
        break;
      case "open-book": S.spread = 1; go("preview", "book-open"); break;
      case "close-book": go("appearance", "book-close"); break;
      case "open-entry": S.managing = false; go("entry", "none"); break;
      case "close-sheet": closeSheet(); break;
      case "straighten": call("sound", "tick"); setStraighten(!WHEEL.straight); break;
      case "pick-space": pickSpace(); break;
      case "pick-template":
        if (TPL.anim) TPL.anim.stop();
        S.template = clamp(Math.round(TPL.pos), 0, TEMPLATES.length - 1);
        if (S.source === "import" && S.photos.length) {
          toast(`用「${TEMPLATES[S.template]}」装订 ${S.photos.length} 张照片`);
          begin();
        } else go("photos");
        break;
      case "add-photos": choose("photos"); break;
      case "remove-upload-photo":
        if (S.photos[i]) { S.photos.splice(i, 1); call("sound", "tap"); render("none"); }
        break;
      case "photo-slot":
        if (S.photos[i]) { snapshot(); curPage().photo = S.photos[i].url; render("none"); save(); toast("已放到当前页"); }
        else choose("photos");
        break;
      case "clear-page-photo":
        snapshot(); curPage().photo = ""; curPage().cutout = false; render("none"); save(); toast("已移除本页照片"); break;
      case "to-binding":
        if (!S.photos.length) toast("没选照片，先用示例照片装订");
        begin();
        break;
      case "open-cover": go("cover"); break;
      case "open-background": go("background"); break;
      case "open-export": go("export"); break;
      case "cover-color": S.cover.color = i; render("none"); save(); break;
      case "bg-color": S.bg = { ...S.bg, kind: "swatch", index: i }; render("none"); save(); break;
      case "bg-card": S.bg = { ...S.bg, kind: "card", index: i }; render("none"); save(); break;
      case "bg-reset": S.bg = { kind: "wood", index: -1, custom: "", photo: "" }; render("none"); save(); toast("已恢复默认木纹背景"); break;
      case "cover-pos": S.cover.pos = i; render("none"); save(); break;
      case "upload-cover": choose("cover"); break;
      case "upload-background": choose("background"); break;
      case "open-palette": S.palette = d.palette; render("none"); break;
      case "close-palette": S.palette = ""; render("none"); break;
      case "palette-color":
        if (d.palette === "cover") { S.cover.custom = C.palette[i]; S.cover.color = 5; }
        else if (d.palette === "background") S.bg = { ...S.bg, kind: "swatch", index: 6, custom: C.palette[i] };
        else { snapshot(); const p = curPage(); p.bgColorIndex = 5; p.bgColorCustom = C.palette[i]; }
        S.palette = ""; render("none"); save(); break;
      case "to-preview": S.spread = Math.floor(S.page / 2) + 1; go("preview", "page-unzoom"); break;
      case "toggle-side": {
        const pair = S.page - (S.page % 2);
        S.page = S.page % 2 ? pair : pair + 1;
        S.selectedSticker = -1;
        call("sound", "flip"); render("none"); save(); break;
      }
      case "open-materials": go("materials"); break;
      case "open-photo-edit": go("photoEdit"); break;
      case "open-text-edit": go("textEdit"); break;
      case "undo": restore(history.undo, history.redo); break;
      case "redo": restore(history.redo, history.undo); break;
      case "search": S.matSearchOpen = true; render("none"); break;
      case "close-search": S.matSearchOpen = false; S.matQuery = ""; render("none"); break;
      case "material-tab": S.materialTab = i; render("none"); save(); break;
      case "add-sticker": {
        snapshot();
        const stTab = d.tab != null ? Number(d.tab) : S.materialTab;
        const stTile = Number(d.tile);
        const page = curPage(), isBorder = stTab === 3;
        const spots = (page.photo ? LAYOUT.photo : LAYOUT.plain).spots;
        const spot = isBorder ? [0.5, 0.5] : spots[page.stickers.length % spots.length];
        page.stickers = page.stickers.concat({ tab: stTab, tile: stTile, x: spot[0], y: spot[1], scale: isBorder ? 1.65 : 1 }).slice(-16);
        recordRecentSticker(stTab, stTile);
        S.matSearchOpen = false;
        call("sound", "tap");
        render("none"); save();
        toast(isBorder ? "边框已贴上（在编辑页可拖动和缩放）" : "已贴到当前页（在编辑页可拖动调整）");
        break;
      }
      case "pe-color": snapshot(); curPage().bgColorIndex = i; curPage().bgColorCustom = ""; render("none"); save(); break;
      case "stroke-width": snapshot(); curPage().strokeWidth = i; render("none"); save(); break;
      case "stroke-color": snapshot(); curPage().strokeColorIndex = i; render("none"); save(); break;
      case "cutout": {
        snapshot();
        const p = curPage();
        p.cutout = !p.cutout;
        call("sound", "tick");
        render("none"); save();
        toast(p.cutout ? "已应用柔边抠图" : "已还原原图");
        break;
      }
      case "select-page": {
        const pair = S.page - (S.page % 2), want = pair + Number(d.side);
        if (want !== S.page) { S.page = want; S.selectedSticker = -1; call("sound", "tick"); render("none"); save(); }
        break;
      }
      case "text-tab": S.text.tab = i; render("none"); save(); break;
      case "text-font": S.text.font = i; render("none"); save(); break;
      case "text-color": S.text.color = i; render("none"); save(); break;
      case "text-size": S.text.size = i; render("none"); save(); break;
      case "text-format":
        if (i < 2) S.text.align = i; else if (i === 2) S.text.bold = !S.text.bold; else S.text.italic = !S.text.italic;
        render("none"); save(); break;
      case "clear-text": snapshot(); curPage().text = ""; render("none"); save(); toast("已清空文字"); break;
      case "turn": turnPage(Number(d.d)); break;
      case "goto-spread": if (Number(d.n) !== S.spread) { S.spread = Number(d.n); call("sound", "flip"); render("fade"); } break;
      case "add-spread": S.pages.push(blankPage(), blankPage()); S.spread = spreadsCount(); call("sound", "flip"); render("fade"); save(); toast(`已添加空白页，现在共 ${spreadsCount()} 跨页`); break;
      case "finish":
        S.made = true;
        commitAlbum();
        S.shelfPage = Math.floor(Math.max(0, S.albumIndex) / 9);
        save(); go("home", "shelf-in"); toast("相册已放回书架，点它可以继续编辑"); break;
      case "export-jpg": exportJpg(d.mode); break;
      case "export-pdf": exportPdf(); break;
      case "export-video": exportVideo(); break;
      default: break;
    }
  }

  // 装订：应用选中模板的真实视觉预设，并将任何 session blob 照片安全转存为压缩 dataURL
  function begin() {
    const preset = TEMPLATE_PRESETS[S.template] || TEMPLATE_PRESETS[0];
    S.made = true; S.spread = 1; S.page = 0; S.selectedSticker = -1; ED.slide = null;
    history.undo.length = history.redo.length = 0;

    S.cover = { color: preset.coverColor, custom: preset.coverCustom || "", pos: preset.coverPos, photo: "" };
    S.bg = { ...preset.bg };
    S.text = { tab: 0, ...preset.text };
    S.title = S.space ? S.space.replace(/^给\s*/, "") : preset.name;

    const initialPhotos = S.photos.length ? S.photos : [{ url: IMG("cover_photo"), name: "示例封面" }];
    S.photos = dedupePhotos(initialPhotos);
    S.pages = layoutPages(S.photos);
    go("binding", "fade"); call("sound", "unfold");

    // 静默将 Cloudflare Pages IndexedDB 空间传来的临时 blob: URL 转为持久化压缩图，防止刷新失效
    if (S.photos.some((p) => p.url && p.url.startsWith("blob:"))) {
      persistBlobPhotos(S.photos).then((stable) => {
        const map = new Map();
        S.photos.forEach((oldP, idx) => { if (stable[idx]) map.set(oldP.url, stable[idx].url); });
        S.photos = stable;
        S.pages.forEach((pg) => { if (pg.photo && map.has(pg.photo)) pg.photo = map.get(pg.photo); });
        if (S.cover.photo && map.has(S.cover.photo)) S.cover.photo = map.get(S.cover.photo);
        save();
      });
    }
  }

  function refreshText() {
    const page = curPage(), hasContent = !!(page.photo || page.stickers.length || page.text.trim());
    stageEl.querySelectorAll('.view:not(.leaving) [data-role="page-text"]').forEach((n) => {
      styleText(n, Number(n.dataset.k), page.text, !!n.dataset.tiny);
      n.hidden = !page.text.trim();
    });
    stageEl.querySelectorAll('.view:not(.leaving) [data-role="page-ph"]').forEach((n) => { n.hidden = hasContent; });
    stageEl.querySelectorAll('.view:not(.leaving) [data-role="text-clear"]').forEach((n) => { n.hidden = !page.text.trim(); });
  }

  let swallowClick = false;
  stageEl.addEventListener("click", (e) => {
    if (swallowClick) { swallowClick = false; e.stopPropagation(); return; }
    const b = e.target.closest("[data-act]");
    if (!b || !b.dataset.act || b.closest(".leaving")) return;
    act(b.dataset.act, b.dataset);
  });

  // 面板跟手下拉收起
  let drag = null;
  stageEl.addEventListener("pointerdown", (e) => {
    const sheet = SHEETS[S.stage];
    drag = null;
    if (!sheet || S.palette || S.matSearchOpen || e.target.closest("textarea, input, .pe-photo-rail, .up-grid")) return;
    const p = pt(e);
    if (p.y < sheet.top - 10 || p.y > sheet.top + 64) return;
    drag = { y0: p.y, y: p.y, t: performance.now(), v: 0, fx: null, sheet, pointer: e.pointerId };
  });
  stageEl.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const p = pt(e), now = performance.now();
    drag.v = drag.v * 0.6 + ((p.y - drag.y) / Math.max(1, now - drag.t)) * 0.4; drag.y = p.y; drag.t = now;
    const dy = p.y - drag.y0;
    if (!drag.fx) {
      if (dy < 8) return;
      const view = stageEl.querySelector(".view:not(.leaving)");
      if (!view) return;
      drag.view = view;
      drag.fx = panelClone(view, drag.sheet);
      drag.fx.classList.add("dragging");
      view.style.clipPath = `inset(0 0 ${874 - drag.sheet.top}px 0)`;
      stageEl.appendChild(drag.fx);
    }
    drag.fx.style.transform = `translateY(${Math.max(-6, dy < 0 ? dy * 0.3 : dy)}px)`;
  });
  const endDrag = () => {
    if (!drag) return;
    const cur = drag; drag = null;
    if (!cur.fx) return;
    swallowClick = true;
    setTimeout(() => { swallowClick = false; }, 0);
    if (cur.y - cur.y0 > 90 || cur.v > 0.6) { closeSheet("drag-down"); return; }
    const from = cur.y - cur.y0;
    cur.fx.animate([{ transform: `translateY(${from}px)` }, { transform: "translateY(-6px)", offset: 0.7 }, { transform: "none" }], { duration: 300, easing: "cubic-bezier(.2,.8,.2,1)" })
      .finished.then(() => { cur.fx.remove(); cur.view.style.clipPath = ""; });
    cur.fx.style.transform = "";
  };
  stageEl.addEventListener("pointerup", endDrag);
  stageEl.addEventListener("pointercancel", endDrag);

  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") back();
  });

  /* ================= 同步总入口共享数据 & 启动 ================= */

  function syncSharedState(st) {
    const media = (st && Array.isArray(st.media) ? st.media : []).filter((m) => m && m.url && String(m.type || "").startsWith("image/"));
    sharedMedia = media.map((m) => ({ url: m.url, name: m.name || "空间里的照片" }));
    if (S.stage === "spaces") render("none");
  }

  const syncInfo = loadSync();
  loadAsync(syncInfo);

  ["home", "spaces_pick", "template_card_1", "template_card_2", "template_card_3", "book_cover", "cover_photo",
    "appearance_fg", "cover_fg", "cover_fg_right", "bg_fg", "bg_wood", "bg_polka", "bg_water",
    "editor", "materials_0", "materials_1", "materials_2", "materials_3", "materials_4",
    "text_font", "text_color", "text_size", "text_format", "bg_doodle", "bg_grass", "bg_pink", "bg_kraft"
  ].forEach((n) => { const i = new Image(); i.src = IMG(n); });

  call("ready", (st) => { syncSharedState(st); render("none"); });
  call("onSync", (st) => { syncSharedState(st); });
  call("onEnter", (st) => {
    if (st) syncSharedState(st);
    call("tabbar", S.stage === "home");
  });
  render("none");
})();
