/* 旧日来信 · 房间里「放回去」的两样东西
   电脑、手机、唱片机把回忆拿出来；这里接住它们留下的东西：
   · 书架 ← 电脑：点开 / 按住看过的照片，洗成相纸插进相册。背面写着那句感官描写、看过它的日子，还能自己写一句。
   · 床头柜 ← 手机：发不出去的话、说给分身的话，折成纸条放进抽屉。
   不做计数、完成度：空插袋就空着。 */

import { ambience, SOUNDS, registerAudioContext } from './devices.js?v=20261110b';

const $ = (s, r = document) => r.querySelector(s);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const day = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : `${d.getMonth() + 1}月${d.getDate()}日`; };
const BACK_SVG = `<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M17 6.4 C23 6.3 27.9 11.1 27.8 17.2 C27.7 23.2 23 28.1 17 28 C10.9 28.1 6.1 23.3 6.2 17.2 C6.3 11.2 11 6.5 17 6.4 Z" fill="#C89A3E"/><path d="M19.6 6.8 Q15.2 11.1 11 15.5 Q10.5 16 11 16.5 Q15.2 20.9 19.8 25.2" fill="none" stroke="#1B0D00" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

/* ---------- 声音：纸、木头，全部合成 ---------- */
let ctx = null;
function ac() {
  if (!ctx) {
    try { ctx = new (window.AudioContext || window.webkitAudioContext)(); registerAudioContext(ctx); } catch (e) { return null; }
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}
let noiseBuf = null;
function noise(c) {
  if (!noiseBuf) {
    noiseBuf = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
    const d = noiseBuf.getChannelData(0); let last = 0;
    for (let i = 0; i < d.length; i++) { last = (last + 0.04 * (Math.random() * 2 - 1)) / 1.04; d[i] = last * 3.2; } // 偏棕的噪声，像木头
  }
  const s = c.createBufferSource(); s.buffer = noiseBuf; s.loop = true; return s;
}
function burst({ freq = 2400, q = 0.8, dur = 0.12, gain = 0.25, type = 'bandpass', delay = 0 } = {}) {
  const c = ac(); if (!c) return;
  const t = c.currentTime + delay, s = noise(c), f = c.createBiquadFilter(), g = c.createGain();
  f.type = type; f.frequency.value = freq; f.Q.value = q;
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  s.connect(f).connect(g).connect(c.destination); s.start(t); s.stop(t + dur + 0.05);
}
function thump(delay = 0) { // 抽屉推到底：一声闷响
  const c = ac(); if (!c) return;
  const t = c.currentTime + delay, o = c.createOscillator(), g = c.createGain();
  o.frequency.setValueAtTime(130, t); o.frequency.exponentialRampToValueAtTime(52, t + 0.16);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.32, t + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
  o.connect(g).connect(c.destination); o.start(t); o.stop(t + 0.3);
  burst({ freq: 900, q: 0.6, dur: 0.07, gain: 0.18, delay });
}
const sfx = {
  paper() { burst({ freq: 3200, q: 0.5, dur: 0.16, gain: 0.12 }); burst({ freq: 5200, q: 0.9, dur: 0.1, gain: 0.06, delay: 0.07 }); },
  page() { burst({ freq: 2600, q: 0.4, dur: 0.32, gain: 0.1 }); burst({ freq: 900, q: 0.7, dur: 0.08, gain: 0.08, delay: 0.3 }); },
  sleeve() { burst({ freq: 6400, q: 1.2, dur: 0.22, gain: 0.05 }); }, // 塑料插袋
  unfold() { burst({ freq: 2800, q: 0.5, dur: 0.12, gain: 0.1 }); burst({ freq: 3600, q: 0.6, dur: 0.14, gain: 0.08, delay: 0.16 }); },
};
// 抽屉拉动时的木头摩擦声：音量跟着拉的速度走
function scraper() {
  const c = ac(); if (!c) return { set() {}, stop() {} };
  const s = noise(c), f = c.createBiquadFilter(), g = c.createGain();
  f.type = 'bandpass'; f.frequency.value = 620; f.Q.value = 1.4; g.gain.value = 0;
  s.connect(f).connect(g).connect(c.destination); s.start();
  return {
    set(v) { const k = clamp(Math.abs(v) / 1.6, 0, 1); g.gain.setTargetAtTime(k * 0.22, c.currentTime, 0.03); f.frequency.setTargetAtTime(520 + k * 380, c.currentTime, 0.05); },
    stop() { g.gain.setTargetAtTime(0, c.currentTime, 0.04); setTimeout(() => { try { s.stop(); } catch (e) {} }, 300); },
  };
}

/* ---------- 浮层 ---------- */
function makeLayer(cls, html) {
  const layer = document.createElement('section');
  layer.className = `keep-layer ${cls}`;
  layer.innerHTML = html + `<button class="dv-back" type="button" aria-label="放回去，回到房间">${BACK_SVG}</button>`;
  document.getElementById('app').appendChild(layer);
  requestAnimationFrame(() => layer.classList.add('on'));
  return layer;
}
async function closeLayer(layer) {
  layer.classList.remove('on'); layer.classList.add('off');
  await sleep(420); layer.remove();
}

/* ---------- 缩略图：洗成相纸时存一张小图（上传的 blob 地址离开房间就失效了） ---------- */
export async function makeThumb(it, max = 420) {
  try {
    const vid = it.kind === 'video';
    const el = vid ? Object.assign(document.createElement('video'), { muted: true, preload: 'auto', playsInline: true, src: it.src }) : Object.assign(new Image(), { src: it.src });
    await new Promise((ok, no) => {
      const t = setTimeout(() => no(new Error('超时')), 8000);
      if (vid) { el.onloadeddata = () => { el.currentTime = Math.min(0.8, (el.duration || 1) / 2); }; el.onseeked = () => { clearTimeout(t); ok(); }; }
      else el.onload = () => { clearTimeout(t); ok(); };
      el.onerror = () => { clearTimeout(t); no(new Error('读不出')); };
    });
    const w = el.videoWidth || el.naturalWidth, h = el.videoHeight || el.naturalHeight;
    if (!w || !h) return null;
    const k = Math.min(1, max / Math.max(w, h)), c = document.createElement('canvas');
    c.width = Math.round(w * k); c.height = Math.round(h * k);
    c.getContext('2d').drawImage(el, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.74);
  } catch (e) { return null; }
}

/* ================================================================ 书架 · 相册 */

// 聊天记录里有没有提过照片里的东西：标签在 TA 说过的话里出现，就把那句原话抄在背面
function mentionOf(p, history = []) {
  const tags = ((p.a && p.a.tags) || []).filter((t) => t && t.length >= 2);
  if (!tags.length) return null;
  const msgs = history.filter((m) => m && m.text);
  for (const pref of ['them', 'me']) {
    for (const m of msgs) {
      if ((m.side === 'me' ? 'me' : 'them') !== pref) continue;
      const tag = tags.find((t) => m.text.includes(t));
      if (tag) return { text: m.text.slice(0, 40), tag, me: pref === 'me' };
    }
  }
  return null;
}

export function openShelf({ box, person = 'TA', history = [], save, onClose } = {}) {
  const photos = box.photos.slice();
  const newFrom = (box.seen && box.seen.photos) || 0; // 上次合上相册以后，新插进来的
  const who = person || 'TA';
  // 一页一张：扉页 → 照片 → 空插袋（补成双数）
  const P = [{ type: 'title' }];
  if (photos.length) photos.forEach((p, i) => P.push({ type: 'photo', p, fresh: i >= newFrom }));
  else P.push({ type: 'hint' });
  if (P.length % 2) P.push({ type: 'empty' });
  const L = (s) => P[2 * s], R = (s) => P[2 * s + 1], last = P.length / 2 - 1;

  const layer = makeLayer('album', `
    <div class="alb">
      <div class="alb-book">
        <div class="alb-page left"></div>
        <div class="alb-page right"></div>
        <div class="alb-spine" aria-hidden="true"></div>
        <button class="alb-turn prev" type="button" aria-label="上一页"></button>
        <button class="alb-turn next" type="button" aria-label="下一页"></button>
      </div>
      <p class="alb-hint">点照片抽出来看 · 点书页两边翻页</p>
    </div>
    <div class="alb-pull" hidden>
      <div class="pull-card">
        <div class="pull-face front"><div class="pull-img"></div></div>
        <div class="pull-face back"></div>
      </div>
      <div class="pull-acts"><button type="button" class="pa-flip">翻到背面</button><button type="button" class="pa-back">塞回去</button></div>
    </div>`);

  const book = $('.alb-book', layer), left = $('.alb-page.left', layer), right = $('.alb-page.right', layer);
  const pull = $('.alb-pull', layer), card = $('.pull-card', layer);
  let s = -1, busy = false, alive = true;

  function cover() {
    return `<div class="cv"><div class="cv-grain"></div><span class="cv-gold">相 册</span><span class="cv-en">PHOTO ALBUM</span>
      <span class="cv-label">和${esc(who)}</span><i class="cv-corner a"></i><i class="cv-corner b"></i></div>`;
  }
  function pageHTML(e) {
    if (!e) return '<div class="pg bare"></div>';
    if (e.type === 'title') {
      return `<div class="pg title"><p class="t-hand">和${esc(who)}</p><p class="t-sub">那时候的照片</p>
        <p class="t-note">${photos.length ? '在电脑里看过的，洗出来放在这儿了。' : ''}</p></div>`;
    }
    if (e.type === 'hint') {
      return `<div class="pg"><div class="slv empty"><i class="slv-sheen"></i></div>
        <p class="pg-pencil">还没有洗出来的照片。<br>书桌上那台电脑里，看过的会收到这里。</p></div>`;
    }
    if (e.type === 'empty') return '<div class="pg"><div class="slv empty"><i class="slv-sheen"></i></div></div>';
    const p = e.p, src = p.thumb || p.src, a = p.a || {};
    const meta = [p.date, a.tod && a.tod !== '不确定' ? a.tod : ''].filter(Boolean).join(' · ');
    return `<div class="pg"><button type="button" class="slv${e.fresh ? ' fresh' : ''}" data-i="${photos.indexOf(p)}">
        ${src ? `<img src="${esc(src)}" alt="" draggable="false">` : '<span class="slv-lost">这张的底片找不到了</span>'}
        ${p.kind === 'video' ? '<i class="slv-vid">▶ 录像里的一帧</i>' : ''}<i class="slv-sheen"></i></button>
        <p class="pg-cap">${esc(meta || p.cap || '')}</p>
        ${p.note ? `<p class="pg-note">${esc(p.note)}</p>` : ''}</div>`;
  }
  function paint() {
    left.innerHTML = s < 0 ? '<div class="pg bare"></div>' : pageHTML(L(s));
    right.innerHTML = s < 0 ? cover() : pageHTML(R(s));
    book.classList.toggle('closed', s < 0);
    $('.alb-turn.prev', layer).hidden = s <= 0;
    $('.alb-turn.next', layer).hidden = s < 0 || s >= last;
  }
  // 翻页：一张书页绕书脊转过去。正面 = 现在右边那页，背面 = 下一个跨页的左边
  async function flip(dir) {
    if (busy) return; const to = s + dir;
    if (to < (s < 0 ? 0 : 0) || to > last) return;
    busy = true; sfx.page();
    const leaf = document.createElement('div'); leaf.className = 'alb-leaf';
    const fromCover = s < 0;
    if (dir > 0) {
      leaf.innerHTML = `<div class="lf front">${fromCover ? cover() : pageHTML(R(s))}</div><div class="lf back">${pageHTML(L(to))}</div>`;
      right.innerHTML = pageHTML(R(to));
      if (fromCover) { book.classList.remove('closed'); left.innerHTML = '<div class="pg bare"></div>'; }
    } else {
      leaf.innerHTML = `<div class="lf front">${pageHTML(R(to))}</div><div class="lf back">${pageHTML(L(s))}</div>`;
      left.innerHTML = pageHTML(L(to));
    }
    book.appendChild(leaf);
    const k = [{ transform: 'rotateY(0deg)' }, { transform: 'rotateY(-180deg)' }];
    await leaf.animate(dir > 0 ? k : k.reverse(), { duration: fromCover ? 900 : 720, easing: 'cubic-bezier(.45,.05,.25,1)', fill: 'forwards' }).finished;
    s = to; paint(); leaf.remove(); busy = false;
  }
  $('.alb-turn.prev', layer).addEventListener('click', () => flip(-1));
  $('.alb-turn.next', layer).addEventListener('click', () => flip(1));
  right.addEventListener('click', (e) => { if (s < 0 && !e.target.closest('.slv')) flip(1); });
  // 横着滑也能翻
  let sw = null;
  book.addEventListener('pointerdown', (e) => { sw = { x: e.clientX, y: e.clientY }; });
  book.addEventListener('pointerup', (e) => {
    if (!sw) return; const dx = e.clientX - sw.x, dy = e.clientY - sw.y; sw = null;
    if (Math.abs(dx) > 46 && Math.abs(dx) > Math.abs(dy) * 1.4) flip(dx < 0 ? 1 : -1);
  });

  /* ---------- 抽出一张：正面是照片，背面是圆珠笔写的字 ---------- */
  let cur = null, playing = false;
  function backHTML(p) {
    const a = p.a || {}, m = mentionOf(p, history);
    const when = [p.date, a.tod && a.tod !== '不确定' ? a.tod : ''].filter(Boolean).join(' · ');
    const seen = (p.seen || [p.at]).filter(Boolean).map(day);
    const seenTxt = seen.length > 1 ? `${seen[0]}看过它，${seen[seen.length - 1]}又看了一次。` : seen.length ? `${seen[0]}看过它。` : '';
    return `<div class="pb">
      ${when ? `<p class="pb-when">${esc(when)}</p>` : ''}
      ${a.sense ? `<p class="pb-sense">${esc(a.sense)}</p><span class="pb-lv" data-l="D">D · AI 看着照片写的</span>` : '<p class="pb-sense dim">背面什么也没写。</p>'}
      ${m ? `<p class="pb-quote">「${esc(m.text)}」</p><span class="pb-lv" data-l="A">A · ${m.me ? '你' : esc(who)}在聊天里说过「${esc(m.tag)}」</span>` : ''}
      <p class="pb-seen">${esc(seenTxt)}</p>
      <label class="pb-line"><input type="text" maxlength="40" placeholder="在背面写一句……" value="${esc(p.note || '')}"></label>
      ${a.sound && SOUNDS[a.sound] ? `<button type="button" class="pb-sound">♪ ${esc(SOUNDS[a.sound])}</button>` : ''}
    </div>`;
  }
  function openPull(i, from) {
    const p = photos[i]; if (!p) return;
    cur = { p, from }; sfx.sleeve();
    const src = p.src || p.thumb;
    $('.pull-img', layer).innerHTML = p.kind === 'video' && p.src
      ? `<video src="${esc(p.src)}" autoplay muted loop playsinline></video>`
      : `<img src="${esc(src)}" alt="" onerror="this.onerror=null;this.src='${esc(p.thumb || '')}'">`;
    $('.pull-face.back', layer).innerHTML = backHTML(p);
    card.classList.remove('flipped'); $('.pa-flip', layer).textContent = '翻到背面';
    pull.hidden = false;
    // 从插袋的位置抽出来
    const r = from.getBoundingClientRect(), c = card.getBoundingClientRect();
    const dx = r.left + r.width / 2 - (c.left + c.width / 2), dy = r.top + r.height / 2 - (c.top + c.height / 2), k = r.width / c.width;
    card.animate([{ transform: `translate(${dx}px, ${dy}px) scale(${k})`, opacity: 0.6 }, { transform: `translate(${dx}px, ${dy - 30}px) scale(${k * 1.04})`, opacity: 1, offset: 0.3 }, { transform: 'none', opacity: 1 }],
      { duration: 640, easing: 'cubic-bezier(.2,.8,.2,1)' });
    from.classList.add('out');
    requestAnimationFrame(() => pull.classList.add('on'));
    const inp = $('.pb-line input', layer);
    const keep = () => { const v = inp.value.trim(); if (v === (p.note || '')) return; p.note = v; save && save(); };
    inp.addEventListener('change', keep); inp.addEventListener('blur', keep);
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { keep(); inp.blur(); } e.stopPropagation(); });
    $('.pb-sound', layer)?.addEventListener('click', (e) => {
      e.stopPropagation(); playing = !playing;
      if (playing) ambience.play(p.a.sound); else ambience.stop();
      e.currentTarget.classList.toggle('on', playing);
    });
  }
  function flipCard() {
    sfx.paper(); const f = card.classList.toggle('flipped');
    $('.pa-flip', layer).textContent = f ? '翻回正面' : '翻到背面';
  }
  async function closePull() {
    if (!cur) return; const { from, p } = cur; cur = null;
    $('.pb-line input', layer)?.blur();
    if (playing) { ambience.stop(); playing = false; }
    sfx.sleeve(); pull.classList.remove('on');
    const r = from.getBoundingClientRect(), c = card.getBoundingClientRect();
    const dx = r.left + r.width / 2 - (c.left + c.width / 2), dy = r.top + r.height / 2 - (c.top + c.height / 2), k = r.width / c.width;
    await card.animate([{ transform: card.classList.contains('flipped') ? 'rotateY(180deg)' : 'none' }, { transform: `translate(${dx}px, ${dy}px) scale(${k})` }], { duration: 420, easing: 'cubic-bezier(.5,0,.3,1)' }).finished;
    pull.hidden = true; from.classList.remove('out');
    // 写过的那句，书页上也看得见
    const pg = from.closest('.pg'); let n = pg && $('.pg-note', pg);
    if (pg && p.note && !n) { n = document.createElement('p'); n.className = 'pg-note'; pg.appendChild(n); }
    if (n) { if (p.note) n.textContent = p.note; else n.remove(); }
  }
  book.addEventListener('click', (e) => { const b = e.target.closest('.slv[data-i]'); if (b && !busy) openPull(+b.dataset.i, b); });
  card.addEventListener('click', (e) => { if (!e.target.closest('input, button')) flipCard(); });
  $('.pa-flip', layer).addEventListener('click', flipCard);
  $('.pa-back', layer).addEventListener('click', closePull);
  pull.addEventListener('click', (e) => { if (e.target === pull) closePull(); });

  const onKey = (e) => {
    if (e.target.tagName === 'INPUT') return;
    if (e.key === 'Escape') { cur ? closePull() : close(); }
    if (!cur && e.key === 'ArrowRight') flip(1);
    if (!cur && e.key === 'ArrowLeft') flip(-1);
  };
  window.addEventListener('keydown', onKey);
  layer.addEventListener('contextmenu', (e) => e.preventDefault());
  layer.addEventListener('dragstart', (e) => e.preventDefault());
  $('.dv-back', layer).addEventListener('click', () => close());

  async function close() {
    if (!alive) return; alive = false;
    window.removeEventListener('keydown', onKey);
    if (cur) await closePull();
    box.seen = { ...(box.seen || {}), photos: photos.length }; save && save();
    await closeLayer(layer);
    onClose && onClose({ photos: photos.length });
  }

  paint();
  // 有新插进来的：打开封面后直接翻到第一张新的
  setTimeout(async () => {
    if (!alive) return;
    await flip(1);
    const target = photos.length && newFrom < photos.length ? Math.floor((newFrom + 1) / 2) : 0;
    for (let k = 0; k < target && alive; k++) { await sleep(120); await flip(1); }
  }, 520);
  return { close };
}

/* ================================================================ 床头柜 · 抽屉 */

// 抽屉里本来就有的几样小东西
const TRINKETS = [
  { cls: 'tk-battery', x: 76, y: 30, r: -18, html: '<i></i><b>5号</b>' },
  { cls: 'tk-pencil', x: 18, y: 70, r: 64, html: '<i></i>' },
  { cls: 'tk-tape', x: 84, y: 72, r: 0, html: '<i></i>' },
  { cls: 'tk-coin', x: 60, y: 82, r: 0, html: '<b>1</b>' },
];

export function openDrawer({ box, person = 'TA', save, onClose } = {}) {
  const notes = box.notes.slice();
  const who = person || 'TA';
  const newFrom = (box.seen && box.seen.notes) || 0;
  const layer = makeLayer('drawer', `
    <div class="dr">
      <div class="dr-cab">
        <div class="dr-slide">
          <div class="dr-in"><div class="dr-floor"></div><div class="dr-items"></div></div>
          <div class="dr-front"><span class="dr-knob"></span></div>
        </div>
        <div class="dr-top" aria-hidden="true"><i class="dr-lamp"></i></div>
      </div>
      <p class="dr-hint">往外拉开抽屉</p>
    </div>
    <div class="nt-open" hidden><div class="nt-paper"><div class="nt-half up"></div><div class="nt-half down"></div><div class="nt-body"></div></div>
      <div class="nt-acts"><button type="button" class="nt-fold">折回去</button></div></div>`);

  const cab = $('.dr-cab', layer), slide = $('.dr-slide', layer), front = $('.dr-front', layer), items = $('.dr-items', layer), hint = $('.dr-hint', layer);
  const ntOpen = $('.nt-open', layer), ntPaper = $('.nt-paper', layer);
  let alive = true, d = 0, max = 0, open = false, raf = 0;

  // 纸条：最新的压在最上面，位置按序号散开（每次打开都在同一个地方）
  const spots = [[34, 34], [54, 46], [26, 54], [46, 26], [62, 62], [38, 66], [70, 40], [22, 32], [52, 72], [66, 24]];
  const notesHTML = notes.length
    ? notes.slice(-10).map((n, k, arr) => {
      const i = notes.length - arr.length + k, [x, y] = spots[(notes.length - 1 - i) % spots.length];
      const r = ((i * 47) % 23) - 11;
      return `<button type="button" class="dr-note${n.twin ? ' twin' : ''}${i >= newFrom ? ' fresh' : ''}" data-i="${i}" style="left:${x}%;top:${y}%;--r:${r}deg;z-index:${10 + k}">
        <i class="fold"></i><span>${esc(day(n.at))}</span></button>`;
    }).join('')
    : `<div class="dr-blank" style="left:44%;top:46%"><p>你还没跟${esc(who)}说过什么。</p><p>手机在书桌上。</p></div>`;
  items.innerHTML = TRINKETS.map((t) => `<i class="tk ${t.cls}" style="left:${t.x}%;top:${t.y}%;--r:${t.r}deg">${t.html}</i>`).join('') + notesHTML;

  function measure() {
    const inH = $('.dr-in', layer).offsetHeight;
    slide.style.setProperty('--inH', `${inH}px`);
    max = inH * 0.94; // 拉到底：里面差不多全露出来
    set(d);
  }
  function set(v) {
    d = v; slide.style.setProperty('--d', `${d}px`);
    const k = max ? d / max : 0;
    cab.style.setProperty('--k', k.toFixed(3));
    hint.classList.toggle('gone', k > 0.25);
  }
  // 弹簧：松手后吸到全开或全关
  function springTo(target, done) {
    cancelAnimationFrame(raf);
    let v = 0;
    const step = () => {
      const f = (target - d) * 0.16; v = (v + f) * 0.72; set(d + v);
      if (Math.abs(target - d) < 0.6 && Math.abs(v) < 0.6) { set(target); done && done(); return; }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
  }
  function settle(isOpen) {
    open = isOpen;
    layer.classList.toggle('is-open', open);
    if (open) {
      burst({ freq: 700, q: 0.8, dur: 0.06, gain: 0.08 });
      hint.textContent = notes.length ? '点一张纸条展开' : '';
    } else { thump(); hint.textContent = '往外拉开抽屉'; }
  }

  // 拖抽屉：跟手，拉过头有阻力；松手过一半就打开
  let drag = null, sc = null;
  front.addEventListener('pointerdown', (e) => {
    e.preventDefault(); front.setPointerCapture(e.pointerId); cancelAnimationFrame(raf);
    drag = { y: e.clientY, d0: d, t: performance.now(), last: e.clientY, moved: 0 };
    sc = scraper();
  });
  front.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const raw = drag.d0 + (e.clientY - drag.y);
    const over = raw > max ? max + (raw - max) * 0.25 : raw < 0 ? raw * 0.2 : raw;
    const now = performance.now(), v = (e.clientY - drag.last) / Math.max(1, now - drag.t);
    drag.t = now; drag.last = e.clientY; drag.moved += Math.abs(v);
    sc && sc.set(v); set(over);
  });
  const release = (e) => {
    if (!drag) return; const moved = Math.abs((e?.clientY ?? drag.y) - drag.y); drag = null;
    sc && sc.stop(); sc = null;
    if (moved < 6) { pull(!open); return; } // 点一下把手：整个拉开 / 推回去
    const toOpen = d > max * 0.42;
    springTo(toOpen ? max : 0, () => { if (toOpen !== open || !toOpen) settle(toOpen); });
  };
  front.addEventListener('pointerup', release);
  front.addEventListener('pointercancel', release);

  function pull(toOpen) {
    const s2 = scraper(); s2.set(1.1);
    springTo(toOpen ? max : 0, () => { s2.stop(); settle(toOpen); });
    setTimeout(() => s2.stop(), 520);
  }

  /* ---------- 展开纸条 ---------- */
  let curNote = null;
  function openNote(i, from) {
    const n = notes[i]; if (!n) return;
    curNote = { i, from }; sfx.unfold();
    $('.nt-body', layer).innerHTML = `
      <p class="nt-date">${esc(day(n.at))}${n.twin ? ' · 说给了分身' : ' · 没发出去'}</p>
      <p class="nt-text">${esc(n.text)}</p>
      <p class="nt-foot">${n.twin ? `这句发给了照着聊天记录拼出来的${esc(who)}。<br>${esc(who)}本人，没有收到。` : `在手机上打完，按了发送。<br>${esc(who)}那边，什么也没有收到。`}</p>
      <span class="nt-lv">A · 你自己写的</span>`;
    ntOpen.hidden = false; from.classList.add('out');
    ntPaper.classList.remove('unfold'); void ntPaper.offsetWidth;
    requestAnimationFrame(() => { ntOpen.classList.add('on'); ntPaper.classList.add('unfold'); });
  }
  async function foldNote() {
    if (!curNote) return; const { from } = curNote; curNote = null;
    sfx.paper(); ntPaper.classList.remove('unfold'); ntOpen.classList.remove('on');
    await sleep(380); ntOpen.hidden = true; from.classList.remove('out', 'fresh');
  }
  items.addEventListener('click', (e) => { const b = e.target.closest('.dr-note'); if (b && open) openNote(+b.dataset.i, b); });
  $('.nt-fold', layer).addEventListener('click', foldNote);
  ntOpen.addEventListener('click', (e) => { if (e.target === ntOpen) foldNote(); });

  const onKey = (e) => { if (e.key === 'Escape') { curNote ? foldNote() : close(); } };
  window.addEventListener('keydown', onKey);
  window.addEventListener('resize', measure);
  layer.addEventListener('contextmenu', (e) => e.preventDefault());
  $('.dv-back', layer).addEventListener('click', () => close());

  async function close() {
    if (!alive) return; alive = false;
    window.removeEventListener('keydown', onKey); window.removeEventListener('resize', measure);
    if (curNote) await foldNote();
    box.seen = { ...(box.seen || {}), notes: notes.length }; save && save();
    if (d > 4) { // 先把抽屉推回去，再离开
      const s2 = scraper(); s2.set(1.2);
      await new Promise((r) => springTo(0, r)); s2.stop(); thump();
      await sleep(260);
    }
    await closeLayer(layer);
    onClose && onClose({ notes: notes.length });
  }

  requestAnimationFrame(() => {
    measure();
    // 有新纸条：抽屉自己滑开一条缝，像没关严
    if (notes.length > newFrom) setTimeout(() => { if (alive && !drag && !open) springTo(max * 0.12); }, 700);
  });
  return { close };
}
