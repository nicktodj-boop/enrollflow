/**
 * 載入畫面的「資料結構機房」。
 *
 * 選課單（方塊）沿著輸送帶依序經過五台機器，每台示範一種資料結構在本作的用法：
 *   MAP 用課號查出課程 → SET 檢查衝堂 → QUEUE 排隊等名額 → STACK 記下操作 → LIST 排進課表
 * 載入進度每往前一段就多一台機器通電；載入完成時鏡頭飛到課表正上方，對齊主畫面的週課表。
 *
 * 為什麼是獨立的檔案：這支程式在背景執行緒 (Web Worker) 執行。CheerpJ 載入 Java 時會佔住主執行緒，
 * 寫在 app.js 的動畫會跟著停格；在背景執行緒畫，Java 再忙也照樣順。
 * 為什麼不用 Three.js：載入畫面本身不能再多等一個下載，所以直接用瀏覽器內建的 WebGL2。
 *
 * 這裡只是動畫，不是真正的選課規則；規則全部在 Java 的 CourseSystem。
 *
 * 檔案順序：設定 → 狀態 → 模擬（每一格往前推一點）→ 繪圖（把狀態畫成方塊）→ 鏡頭 → WebGL → 與 app.js 的訊息往來
 *
 * 座標：x 往右、y 往上、z 往觀眾；1 單位約等於一個方塊的寬。
 */
'use strict';

// ============================================================
// 設定
// ============================================================

/** 調色盤的位置編號；實際顏色由 app.js 從 style.css 的變數讀來，深淺色主題共用。 */
const C = { bg: 0, panel: 1, ink: 2, onInk: 3, violet: 4, soft: 5, lime: 6, onLime: 7, alert: 8, line: 9 };

/** 五台機器，順序就是通電順序。at = 在輸送帶上的位置，hold = 還沒通電時方塊停在哪裡等。 */
const MACHINES = [
  { name: 'MAP', note: '字典：用課號查課程', at: 6.5, hold: 3.2, text: [-7.5, -2.4], shot: [-7.5, 1, -4.7, 6] },
  { name: 'SET', note: '集合：檢查有沒有衝堂', at: 15.5, hold: 12.2, text: [1.5, -2.4], shot: [1.5, 0.8, -6, 6] },
  { name: 'QUEUE', note: '佇列：先排先補', at: 31, hold: 22, text: [14.6, -1], shot: [11, 0.8, 0.2, 6.6] },
  { name: 'STACK', note: '堆疊：復原上一步', at: 38.8, hold: 36, text: [4.2, 8], shot: [4.6, 1, 4.9, 6.2] },
  { name: 'LIST', note: '清單：排進我的課表', at: 44.2, hold: 42, text: [-6.5, 11], shot: [-6, 0.4, 6, 6.6] },
];
const [MAP, SET, QUEUE, STACK, LIST] = [0, 1, 2, 3, 4];

/** 全景鏡頭：[x, y, z, 要拍進來的半徑]。 */
const WIDE = [-1.2, 0.4, 0.6, 14.6];

/** 輸送帶的轉折點 [x, z]，繞一圈把五台機器串起來。 */
const PATH = [[-14, -4.5], [9.5, -4.5], [9.5, 5.5], [-1.2, 5.5]];
const PATH_LENGTH = 44.2;
const BELT_Y = 0.3;           // 輸送帶表面的高度
const LANE_START = 23.6;      // 從這裡開始算是在排隊

/** 節奏：方塊速度（單位／秒）、前後方塊的最小間距、自動送出選課單的間隔（秒）。 */
const SPEED = 7;
const GAP = 1.5;
const SPAWN_EVERY = 1.7;

/** 課表：一天的寬、一節的高、左上角座標。 */
const BOARD = { cw: 1.5, ch: 0.72, x: -10.25, z: 1.9, y: 0.12 };
/** 時段板（SET）：每天一欄、每節一列，被佔用的時段會升起來。 */
const PINS = { cw: 1, ch: 0.5, x: -1, z: -11.7 };
/** 課程櫃（MAP）：6 欄 4 列抽屜。 */
const DRAWERS = { cols: 6, rows: 4, w: 1.25, h: 0.8, x: -11.25, z: -7.2 };

/**
 * 依序送進機房的選課單，課號與時段取自 CourseData。
 * 2237、2243、2233 會和前面已選的課衝堂，在 SET 被擋下；2242 選上後示範一次「復原」。
 */
const REQUESTS = [
  { code: '2210', slots: [301, 302, 102] },
  { code: '2213', slots: [103, 104, 209] },
  { code: '2237', slots: [103, 104] },
  { code: '2216', slots: [106, 107, 108] },
  { code: '2219', slots: [303, 304, 505, 110] },
  { code: '2242', slots: [201, 202], undo: true },
  { code: '2243', slots: [106, 107] },
  { code: '2236', slots: [406, 407] },
  { code: '2233', slots: [301, 302, 305] },
  { code: '2223', slots: [508, 509], last: true },
];

/** 課程櫃抽屜上的課號：REQUESTS 用到的都在裡面，其餘補滿 24 格。 */
const DRAWER_CODES = [
  '2210', '2211', '2212', '2213', '2214', '2216', '2219', '2220', '2221', '2222', '2223', '2224',
  '2227', '2230', '2233', '2236', '2237', '2241', '2242', '2243', '2244', '2245', '2246', '2235',
];

// ============================================================
// 小工具
// ============================================================

const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const mix = (a, b, t) => a + (b - a) * t;
/** 把 t 在 [a, b] 之間的進度換算成 0–1。 */
const span = (t, a, b) => clamp((t - a) / (b - a));
const easeOut = (t) => 1 - Math.pow(1 - t, 4);
const easeIn = (t) => t * t * t;
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
/** 拋物線：0 → 1 → 0，方塊跳躍的高度用。 */
const arc = (t) => 4 * t * (1 - t);
/** 固定的假亂數（同一個 n 永遠得到同一個值），機櫃高矮與燈號用。 */
const hash = (n) => { const s = Math.sin(n * 127.1) * 43758.5453; return s - Math.floor(s); };

/** 輸送帶上距離起點 s 的位置與行進方向。 */
function onPath(s) {
  let rest = Math.max(0, s);
  for (let i = 0; i < PATH.length - 1; i++) {
    const [x0, z0] = PATH[i];
    const [x1, z1] = PATH[i + 1];
    const len = Math.abs(x1 - x0) + Math.abs(z1 - z0);   // 每段都和座標軸平行
    if (rest <= len || i === PATH.length - 2) {
      const t = Math.min(1, rest / len);
      return { x: mix(x0, x1, t), z: mix(z0, z1, t), alongX: z0 === z1 };
    }
    rest -= len;
  }
  return null;
}

/** 把 [103, 104, 209] 這種時段編碼合併成連續的區段：{ day, from, len }。 */
function toRuns(slots) {
  const runs = [];
  for (const slot of slots.slice().sort((a, b) => a - b)) {
    const last = runs[runs.length - 1];
    if (last && slot === last.day * 100 + last.from + last.len) last.len += 1;
    else runs.push({ day: Math.floor(slot / 100), from: slot % 100, len: 1 });
  }
  return runs;
}

// ============================================================
// 狀態
// ============================================================

let now = 0;                              // 模擬時間（秒）
let progress = 0;                         // 載入進度 0–100，後方機櫃依它一座座升起
let hurry = 1;                            // 時間倍率：最後一步會加快
let frozen = false;                       // 載入失敗：斷電停住

const poweredAt = MACHINES.map(() => Infinity);
const isOn = (m) => now >= poweredAt[m];

let belt = [];                            // 輸送帶上的選課單，最前面的在 index 0
let dropped = [];                         // 玩家點出來、還沒跳上輸送帶的選課單
let flights = [];                         // 正在飛的東西：{ start, dur, draw(t), done() }
let bubbles = [];                         // 浮在機器上方的程式碼，例如 poll()
let ripples = [];                         // 地板波紋：{ x, z, start, color }

let nextRequest = 0;
let lastSpawn = -Infinity;
let lastPoll = -Infinity;

let taken = new Set();                    // SET 機器目前佔用的時段
let takenRound = 0;
let scan = null;                          // 正在比對的選課單：{ slots, hits, start }
let plates = [];                          // STACK 機器上的紀錄：{ code, start }
let blocks = [];                          // LIST 課表上的課：{ code, day, from, len, start }
let listRound = 0;                        // 課表正在排第幾輪；下一輪的方塊要等課表清空才放行
let undoing = false;                      // 復原示範進行中，暫時不放下一位

/** 讓某個東西飛一段時間；draw 每一格都會被呼叫，t 是 0–1 的進度。 */
function fly(dur, draw, done) {
  flights.push({ start: now, dur, draw, done });
}

/** 在 (x, y, z) 上方浮出一行程式碼。 */
function say(text, x, y, z, dur = 1.3) {
  bubbles = bubbles.filter((b) => Math.hypot(b.x - x, b.z - z) > 1.2);   // 同一個位置只留最新的
  bubbles.push({ text, x, y, z, start: now, dur });
}

function ripple(x, z, color = C.soft) {
  ripples.push({ x, z, start: now, color });
  if (ripples.length > 8) ripples.shift();
}

// ============================================================
// 模擬：每一格把狀態往前推 dt 秒
// ============================================================

/** 拿下一張選課單。round 是第幾輪，換輪時課表會清空重來。 */
function takeRequest() {
  const request = REQUESTS[nextRequest % REQUESTS.length];
  const round = Math.floor(nextRequest / REQUESTS.length);
  nextRequest += 1;
  return { ...request, round, s: 0, next: MAP, state: 'belt', start: now, found: false, queued: false };
}

function step(dt) {
  now += dt;
  spawn();
  moveBelt(dt);
  pollQueue();
  for (const f of flights.filter((x) => now - x.start >= x.dur)) if (f.done) f.done();
  flights = flights.filter((f) => now - f.start < f.dur);
  bubbles = bubbles.filter((b) => now - b.start < b.dur);
}

/** 入口有空位就放一張選課單上輸送帶；玩家點出來的優先。 */
function spawn() {
  const tail = belt[belt.length - 1];
  if (tail && tail.s < GAP) return;
  if (dropped.length) {
    if (now - dropped[0].start < 0.45) return;           // 還在往下掉
    const p = dropped.shift();
    const [ex, ez] = PATH[0];
    p.state = 'join';
    p.start = now;
    p.from = { x: p.x, z: p.z };
    belt.push(p);
    fly(0.55, () => {}, () => { p.state = 'belt'; p.start = now; ripple(ex, ez); });
    return;
  }
  if (now - lastSpawn < SPAWN_EVERY || belt.length > 14) return;
  lastSpawn = now;
  belt.push(Object.assign(takeRequest(), { state: 'fall' }));
}

/** 輸送帶：每張選課單往前走，不能超過前一張；走到機器前就停下來處理。 */
function moveBelt(dt) {
  let ahead = null;
  for (const p of belt.slice()) {
    if (p.state === 'belt') {
      const m = p.next;
      const stop = isOn(m) ? MACHINES[m].at : MACHINES[m].hold;
      const limit = Math.min(stop, ahead ? ahead.s - GAP : Infinity);
      const before = p.s;
      p.s = Math.max(p.s, Math.min(limit, p.s + SPEED * dt));
      if (m === QUEUE && !p.queued && p.s > LANE_START && p.s === before) {
        p.queued = true;                                 // 停下來的那一刻 = 排到隊尾
        const at = onPath(p.s);
        say('offer()', at.x, 1.9, at.z, 1);
      }
      if (isOn(m) && p.s >= stop - 0.001 && m !== QUEUE) enter(p, m);
    } else if (p.state === 'fall' && now - p.start > 0.35) {
      p.state = 'belt';                                    // 落地，開始往前走
      ripple(...PATH[0]);
    } else if (p.state === 'map' && now - p.start > 0.85) {
      release(p);
    } else if (p.state === 'set' && now - p.start > 1.15) {
      release(p);
    } else if (p.state === 'stack' && now - p.start > 0.6) {
      release(p);
    }
    if (belt.includes(p)) ahead = p;
  }
}

/** 處理完，離開機器繼續往前。 */
function release(p) {
  p.state = 'belt';
  p.start = now;
  p.next += 1;
}

/** 走到機器 m 的位置，開始處理。 */
function enter(p, m) {
  p.start = now;
  if (m === MAP) {
    p.state = 'map';
    say(`get("${p.code}")`, -7.5, 4.4, -6.2);
    fly(0.6, () => {}, () => { p.found = true; });       // 抽屜裡的課程資料落到方塊上
  } else if (m === SET) {
    p.state = 'set';
    if (p.round !== takenRound) { taken = new Set(); takenRound = p.round; }
    const hits = p.slots.filter((slot) => taken.has(slot));
    scan = { slots: p.slots, hits, start: now };
    say(hits.length ? `retainAll() = [${hits.join(', ')}]` : 'retainAll() = []', 1.5, 4.3, -8.6, 1.5);
    fly(0.75, () => {}, () => {
      scan = null;
      if (hits.length) toss(p);
      else for (const slot of p.slots) taken.add(slot);
    });
  } else if (m === STACK) {
    p.state = 'stack';
    const level = plates.length;
    say(`push(ADD ${p.code})`, 4.2, 1.9 + level * 0.4, 2.2);
    fly(0.5, (t) => {
      const e = easeInOut(t);
      box(4.2, mix(1, 0.3 + level * 0.4, e) + arc(t) * 2.2, mix(5.5, 2.2, e), mix(1.1, 2.4, e), 0.3, mix(0.9, 1.5, e), C.violet, C.violet, C.panel);
    }, () => { plates.push({ code: p.code, start: now }); });
  } else if (m === LIST) {
    belt = belt.filter((x) => x !== p);
    place(p);
  }
}

/** 衝堂：從時段板上被甩出去，在半空中散掉。 */
function toss(p) {
  belt = belt.filter((x) => x !== p);
  ripple(1.5, -9.2, C.alert);
  fly(0.8, (t) => {
    box(1.5 + t * 3.4, 2.6 + arc(t * 0.75) * 2.4 - t * 1.4, -9.2 + t * 9, 1.2, 0.8, 1, C.alert, C.alert, C.panel, 1 - span(t, 0.45, 1), p.code, 0, t * 5, t * 6);
  });
}

/** 佇列閘門：STACK 通電後開始放行；隊伍短的時候放慢一點，讓人看得到「有人在排」。 */
function pollQueue() {
  if (!isOn(QUEUE) || !isOn(STACK) || undoing) return;
  const line = belt.filter((p) => p.next === QUEUE && p.s > LANE_START);
  const front = line[0];
  if (!front || front.s < MACHINES[QUEUE].at - 0.001 || front.round !== listRound) return;
  const wait = now - lastPoll;
  const pause = plates.length < 2 ? 1.2 : 3.6;           // 堆疊剛開始時放快一點，鏡頭還在才看得到一塊疊一塊
  if (wait > pause || (line.length >= 3 && wait > 1.5) || (line.length >= 4 && wait > 1)) {
    lastPoll = now;
    front.next = STACK;
    say('poll()', 9.5, 3.1, 3.6);
    if (front.undo) undoing = true;
  }
}

/** 排進課表：依時段拆成幾段，各自飛到自己的格子。 */
function place(p) {
  const runs = toRuns(p.slots);
  runs.forEach((run, i) => {
    const target = cellRect(run);
    const [sx, sz] = PATH[PATH.length - 1];
    fly(0.55 + i * 0.09, (t) => {
      const e = easeInOut(t);
      box(mix(sx, target.x, e), mix(BELT_Y, BOARD.y, e) + arc(t) * 3, mix(sz, target.z, e),
        mix(1.2, target.w, e), mix(0.8, 0.5, e), mix(1, target.d, e), C.ink, C.violet, C.panel, 1, p.code, 0, 0, -Math.PI * 2 * e);
    }, () => {
      blocks.push({ ...run, code: p.code, start: now });
      ripple(target.x, target.z);
      if (i < runs.length - 1) return;
      if (p.undo) fly(0.7, () => {}, () => undo(p));
      if (p.last) fly(1.2, () => {}, clearList);
    });
  });
  say(`add(${p.code})`, -2.4, 2.2, 5.5);
}

/** 復原：堆疊最上面那筆 pop 出來，課表上那門課跟著消失。 */
function undo(p) {
  const level = plates.length - 1;
  plates.pop();
  say('pop()', 4.2, 2.4 + level * 0.4, 2.2);
  fly(0.7, (t) => box(4.2, 0.3 + level * 0.4 + easeOut(t) * 3, 2.2, 2.4, 0.3, 1.5, C.lime, C.lime, C.onLime, 1 - span(t, 0.5, 1), `ADD ${p.code}`, 1));
  vanish(blocks.filter((b) => b.code === p.code), C.lime);
  blocks = blocks.filter((b) => b.code !== p.code);
  for (const slot of p.slots) if (takenRound === p.round) taken.delete(slot);
  fly(0.8, () => {}, () => { undoing = false; });
}

/** 一輪結束：課表和堆疊一起清空，跟遊戲按「下一天」會清空復原堆疊一樣。 */
function clearList() {
  say('clear()', 4.2, 2.4 + plates.length * 0.4, 2.2);
  vanish(blocks, C.violet);
  const old = plates;
  fly(0.6, (t) => old.forEach((plate, i) => drawPlate(plate.code, i, 1 - t)));
  blocks = [];
  plates = [];
  listRound += 1;
}

/** 課表上的方塊往上浮並散掉。 */
function vanish(gone, color) {
  fly(0.7, (t) => {
    for (const b of gone) {
      const r = cellRect(b);
      box(r.x, BOARD.y + easeIn(t) * 3, r.z, r.w, 0.5, r.d, color, C.violet, C.panel, 1 - t, b.code);
    }
  });
}

/** 課表上某一段的中心與大小。 */
const cellRect = ({ day, from, len }) => ({
  x: BOARD.x + (day - 0.5) * BOARD.cw,
  z: BOARD.z + (from - 1 + len / 2) * BOARD.ch,
  w: BOARD.cw,
  d: len * BOARD.ch,
});

// ============================================================
// 繪圖：把目前狀態變成一堆方塊
// ============================================================

/** 一個方塊 26 個數字：三個軸向量與位置 12、頂面／側面／邊線顏色與透明度 4、文字範圍 4、文字縮放 2、文字畫在哪一面 1、保留 3。 */
const STRIDE = 26;
let data = new Float32Array(STRIDE * 1500);
let count = 0;

/** 文字貼圖上每個字串的位置，由 app.js 畫好後送過來。 */
let glyphs = {};

/** 降落階段用：機房其他東西的透明度（1 → 0），課表底板不受影響。 */
let roomAlpha = 1;

/**
 * 畫一個方塊。x、z 是中心，y 是底部。
 * @param {number} top 頂面顏色編號
 * @param {number} side 側面顏色編號
 * @param {number} edge 邊線與文字的顏色編號
 * @param {number} [alpha] 小於 1 時用網點方式變淡，不必處理透明物件的前後順序
 * @param {string} [label] 要印的文字
 * @param {number} [face] 0 = 印在頂面、1 = 印在正面、2 = 只有文字（地板用）、3 = 頂面畫 5 × 10 格線
 * @param {number} [yaw] 水平旋轉
 * @param {number} [tilt] 前後翻轉
 */
function box(x, y, z, w, h, d, top, side, edge, alpha = 1, label = '', face = 0, yaw = 0, tilt = 0) {
  const a = alpha * roomAlpha;
  if (a <= 0 || h <= 0) return;
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const ct = Math.cos(tilt);
  const st = Math.sin(tilt);
  put([w * cy, 0, -w * sy], [h * st * sy, h * ct, h * st * cy], [d * ct * sy, -d * st, d * ct * cy],
    [x, y + h / 2, z], top, side, edge, a, label, face, w, face === 1 ? h : d);
}

/** 把一個方塊寫進要送給顯示卡的陣列。 */
function put(ax, ay, az, pos, top, side, edge, alpha, label, face, faceW, faceH) {
  if ((count + 1) * STRIDE > data.length) {
    const bigger = new Float32Array(data.length * 2);
    bigger.set(data);
    data = bigger;
  }
  const g = glyphs[label];
  let fitX = 0;
  let fitY = 0;
  if (face === 3) {
    fitX = 5;
    fitY = 10;
  } else if (g) {
    // 文字等比例塞進這一面，四周留 12% 的邊
    const scale = Math.min(faceW * (face === 2 ? 1 : 0.86) / g.aspect, faceH * (face === 2 ? 1 : 0.8));
    fitX = faceW / (scale * g.aspect);
    fitY = faceH / scale;
  }
  data.set([...ax, ...ay, ...az, ...pos, top, side, edge, alpha, ...(g ? g.uv : [0, 0, 0, 0]), fitX, fitY, face, 0, 0, 0], count * STRIDE);
  count += 1;
}

/** 機器 m 的第 i 個零件長出來多少（0–1）：通電後零件一個接一個從地板升起。 */
const grown = (m, i = 0) => easeOut(span(now - poweredAt[m] - i * 0.03, 0, 0.6));
/** 剛升起的零件先亮紫色，再變回原本的顏色。 */
const fresh = (m, i, color) => (now - poweredAt[m] - i * 0.03 < 0.5 ? C.violet : color);

function drawRoom() {
  drawFloorText();
  drawRacks();
  drawBelt();
  drawMap();
  drawSet();
  drawQueue();
  drawStack();
  drawList();
  for (const p of belt) drawPacket(p);
  for (const p of dropped) {
    const t = span(now - p.start, 0, 0.35);
    box(p.x, (1 - easeIn(t)) * 11, p.z, 1.2, 0.8, 1, C.panel, C.panel, C.ink, 1, p.code);
  }
  for (const f of flights) f.draw(span(now - f.start, 0, f.dur));
}

/** 地板上的機器名稱：還沒通電是淺灰，通電後變深，鏡頭正在介紹的那台是紫色。 */
function drawFloorText() {
  MACHINES.forEach((m, i) => {
    const [x, z] = m.text;
    const color = !isOn(i) ? C.line : i === camera.focus ? C.violet : C.ink;
    box(x, 0, z, 7, 0.01, 2.1, C.bg, C.bg, color, 1, m.name, 2);
    if (isOn(i)) box(x, 0, z + 1.55, 7, 0.01, 0.62, C.bg, C.bg, C.ink, 1, m.note, 2);
  });
}

/** 機房後方與兩側的機櫃，載入進度每多一點就多升起一座；小燈亂閃。 */
function drawRacks() {
  for (let i = 0; i < 34; i++) {
    const e = easeOut(span(progress, i * 2.2, i * 2.2 + 9));
    if (e <= 0) continue;
    const back = i % 2 === 0;
    const k = Math.floor(i / 2);
    const x = back ? -17 + k * 2.3 : (k % 2 ? 19.6 : -19.2);
    const z = back ? -15.5 : -13 + k * 1.15;
    if (x < 0 && !back && z > -2) continue;              // 左前方留空，不擋到鏡頭
    const h = (2.6 + hash(i) * 3) * e;
    box(x, 0, z, 1.9, h, 1.9, C.panel, C.panel, C.ink);
    for (let j = 0; j < 4; j++) {
      const y = 0.5 + j * 0.55;
      if (y > h - 0.4) break;
      const lit = hash(i * 9 + j + Math.floor(now * 3 + hash(i + j) * 7)) > 0.45;
      box(x - 0.45, y, z + 0.97, 0.7, 0.14, 0.04, lit ? C.violet : C.line, lit ? C.violet : C.line, lit ? C.violet : C.line);
    }
  }
}

/** 輸送帶：底座加上往前捲動的橫條。 */
function drawBelt() {
  for (let i = 0; i < PATH.length - 1; i++) {
    const [x0, z0] = PATH[i];
    const [x1, z1] = PATH[i + 1];
    const alongX = z0 === z1;
    box((x0 + x1) / 2, 0, (z0 + z1) / 2, alongX ? Math.abs(x1 - x0) + 1.5 : 1.5, BELT_Y - 0.06 + i * 0.004, alongX ? 1.5 : Math.abs(z1 - z0) + 1.5, C.panel, C.panel, C.ink);
  }
  const every = 0.74;
  for (let s = (now * SPEED * 0.5) % every; s < PATH_LENGTH; s += every) {
    const p = onPath(s);
    if (PATH.slice(1, -1).some(([x, z]) => Math.hypot(p.x - x, p.z - z) < 0.8)) continue;   // 轉角不畫，否則直的橫的會疊在一起
    box(p.x, BELT_Y - 0.05, p.z, p.alongX ? 0.07 : 1.2, 0.04, p.alongX ? 1.2 : 0.07, C.line, C.line, C.line);
  }
}

/** 輸送帶上的一張選課單。查到課程之前是空心的，查到之後變成深色。 */
function drawPacket(p) {
  const at = onPath(p.s);
  let { x, z } = at;
  let y = BELT_Y;
  let tilt = 0;
  const t = now - p.start;
  if (p.state === 'join') {
    const e = span(t, 0, 0.55);
    x = mix(p.from.x, at.x, easeInOut(e));
    z = mix(p.from.z, at.z, easeInOut(e));
    y = mix(0, BELT_Y, e) + arc(e) * 3;
    tilt = Math.PI * 2 * easeInOut(e);
  } else if (p.state === 'set') {
    // 跳到時段板上方比對，再跳回輸送帶
    const out = easeInOut(span(t, 0, 0.35));
    const home = easeInOut(span(t, 0.8, 1.15));
    const away = out - home;
    y += away * 2.4;
    z = mix(at.z, -9.2, away);
  } else if (p.state === 'fall') {
    y += (1 - easeIn(span(t, 0, 0.35))) * 9;             // 從天花板掉到輸送帶入口
  }
  const hit = p.state === 'set' && scan && scan.hits.length > 0 && t > 0.4;
  const top = hit ? C.alert : p.found ? C.ink : C.panel;
  const side = hit ? C.alert : p.found ? C.violet : C.panel;
  box(x, y, z, 1.2, 0.8, 1, top, side, p.found ? C.panel : C.ink, 1, p.code, 0, 0, tilt);
}

/** MAP：一整面抽屜，查到的那一格彈出來，課程資料掉到方塊上。 */
function drawMap() {
  if (!isOn(MAP)) return;
  const active = belt.find((p) => p.state === 'map');
  const t = active ? now - active.start : 0;
  for (let i = 0; i < DRAWERS.cols * DRAWERS.rows; i++) {
    const col = i % DRAWERS.cols;
    const row = DRAWERS.rows - 1 - Math.floor(i / DRAWERS.cols);
    const e = grown(MAP, col * 2 + row * 3);
    const x = DRAWERS.x + (col + 0.5) * DRAWERS.w;
    const hot = active && DRAWER_CODES[i] === active.code;
    const pull = hot ? (easeOut(span(t, 0, 0.25)) - easeIn(span(t, 0.6, 0.85))) * 1.1 : 0;
    const color = hot ? C.violet : fresh(MAP, col * 2 + row * 3, C.panel);
    box(x, row * DRAWERS.h * e, DRAWERS.z + pull, DRAWERS.w, DRAWERS.h * e, 1.6, color, color, hot ? C.panel : C.ink, 1, DRAWER_CODES[i], 1);
    if (hot && t > 0.22 && t < 0.6) {
      const f = span(t, 0.22, 0.6);
      box(mix(x, -7.5, easeInOut(f)), mix(row * DRAWERS.h + 0.3, BELT_Y + 0.8, f) + arc(f) * 1.6, mix(DRAWERS.z + 1.2, -4.5, easeInOut(f)), 1, 0.25, 0.8, C.violet, C.violet, C.panel);
    }
  }
}

/** SET：5 天 × 10 節的時段板。已佔用的升起來；正在比對的亮萊姆色，重疊的變紅。 */
function drawSet() {
  if (!isOn(SET)) return;
  box(1.5, 0, -9.2, 5.5 * grown(SET), 0.12, 5.5 * grown(SET), C.panel, C.panel, C.ink);
  for (let day = 1; day <= 5; day++) {
    for (let period = 1; period <= 10; period++) {
      const slot = day * 100 + period;
      const i = day + period;
      const scanning = scan && scan.slots.includes(slot);
      const rise = scanning ? easeOut(span(now - scan.start, 0.3, 0.5)) : 0;
      const isTaken = taken.has(slot);
      const h = mix(isTaken ? 0.75 : 0.14, 1.05, rise);
      const color = rise > 0 ? (isTaken ? C.alert : C.lime) : isTaken ? C.violet : fresh(SET, i, C.panel);
      box(PINS.x + (day - 0.5) * PINS.cw, 0.12, PINS.z + (period - 0.5) * PINS.ch, 0.82, h * grown(SET, i), 0.36, color, color, C.ink);
    }
  }
}

/** QUEUE：閘門與排隊的位置。閘門打開時放最前面那一個過去。 */
function drawQueue() {
  if (!isOn(QUEUE)) return;
  const open = 1 - easeInOut(span(now - lastPoll, 0.25, 0.75));
  const e = grown(QUEUE);
  box(8.5, 0, 4, 0.3, 2.6 * e, 0.3, C.ink, C.ink, C.panel);
  box(10.5, 0, 4, 0.3, 2.6 * e, 0.3, C.ink, C.ink, C.panel);
  const barrier = open > 0.05 ? C.lime : C.violet;
  box(9.5, mix(0.75, 2.05, open) * e, 4, 1.8, 0.42, 0.18, barrier, barrier, C.ink);
  for (let i = 0; i < 5; i++) {
    const z = 3 - i * GAP;
    const g = grown(QUEUE, 4 + i * 4);
    box(8.45, 0, z, 0.22, 0.5 * g, 1.1, fresh(QUEUE, 4 + i * 4, C.panel), C.panel, C.ink);
    box(10.55, 0, z, 0.22, 0.5 * g, 1.1, fresh(QUEUE, 4 + i * 4, C.panel), C.panel, C.ink);
  }
  box(7.1, 0, 3, 2.2, 0.01, 0.6, C.bg, C.bg, C.ink, 1, 'front', 2);
  box(7.1, 0, -3, 2.2, 0.01, 0.6, C.bg, C.bg, C.ink, 1, 'rear', 2);
}

const drawPlate = (code, level, alpha = 1, color = C.violet) =>
  box(4.2, 0.3 + level * 0.4, 2.2, 2.4, 0.3, 1.5, color, color, C.panel, alpha, `ADD ${code}`, 1);

/** STACK：四根立柱圍起來的豎井，紀錄一片片往上疊。 */
function drawStack() {
  if (!isOn(STACK)) return;
  box(4.2, 0, 2.2, 3.1, 0.25 * grown(STACK), 2.2, C.panel, C.panel, C.ink);
  [[-1.4, -0.95], [1.4, -0.95], [-1.4, 0.95], [1.4, 0.95]].forEach(([dx, dz], i) => {
    box(4.2 + dx, 0, 2.2 + dz, 0.16, 3.6 * grown(STACK, 4 + i * 4), 0.16, C.ink, C.ink, C.ink);
  });
  plates.forEach((plate, i) => {
    const isTop = i === plates.length - 1;
    drawPlate(plate.code, i, 1, isTop ? C.violet : C.ink);
  });
}

/** LIST：我的課表。底板在降落時要留著，所以不受 roomAlpha 影響。 */
function drawList() {
  if (!isOn(LIST) && landing === null) return;
  const e = landing === null ? grown(LIST) : 1;
  const w = BOARD.cw * 5;
  const d = BOARD.ch * 10;
  const keep = roomAlpha;
  roomAlpha = 1;
  box(BOARD.x + w / 2, 0, BOARD.z + d / 2, w * e, BOARD.y, d * e, C.panel, C.panel, keep > 0 ? C.ink : C.line, 1, '', 3);
  roomAlpha = keep;
  for (let day = 1; day <= 5; day++) box(BOARD.x + (day - 0.5) * BOARD.cw, 0, BOARD.z - 0.6, BOARD.cw, 0.01, 0.62, C.bg, C.bg, C.ink, 1, '一二三四五'[day - 1], 2);
  for (const b of blocks) {
    const r = cellRect(b);
    box(r.x, BOARD.y + (1 - roomAlpha) * 5, r.z, r.w, 0.5, r.d, now - b.start < 0.45 ? C.violet : C.ink, C.violet, C.panel, 1, b.code);
  }
}

/** 浮在空中的程式碼：永遠面向鏡頭，畫在所有東西前面。 */
function drawBubbles() {
  const { right, up, back } = camera.axes;
  for (const b of bubbles) {
    const g = glyphs[b.text];
    if (!g) continue;
    const t = now - b.start;
    const open = easeOut(span(t, 0, 0.16));               // 底色先由窄拉開，再出現文字
    if (open <= 0) continue;
    const h = 34 * 2 * camera.dist / (FOCAL * screen.h);   // 不管鏡頭遠近，在畫面上都是約 34 像素高
    const w = h * 0.8 * g.aspect / 0.86 * open;
    put(right.map((v) => v * w), up.map((v) => v * h), back.map((v) => v * 0.01),
      [b.x, b.y + h * (0.4 + easeOut(span(t, 0, 0.4)) * 0.4), b.z], C.ink, C.ink, C.onInk, roomAlpha, open > 0.98 ? b.text : '', 1, w, h);
  }
}

// ============================================================
// 鏡頭
// ============================================================

const FOV = 26 * Math.PI / 180;
const FOCAL = 1 / Math.tan(FOV / 2);
const REST = { yaw: 0.44, pitch: 0.68 };

/** 畫布大小（CSS 像素）與沒有被卡片蓋住的區域，機房要擺在這塊區域的正中間。 */
let screen = { w: 1, h: 1, area: { x: 0, y: 0, w: 1, h: 1 } };

const camera = {
  x: MACHINES[MAP].shot[0], y: 1, z: MACHINES[MAP].shot[2], dist: 60,
  yaw: REST.yaw - 0.35, pitch: REST.pitch,
  offsetX: 0, offsetY: 0, scaleX: 1, scaleY: 1,
  focus: -1,                         // 正在拍哪台機器；-1 = 全景
  dragYaw: 0, dragPitch: 0, touched: -Infinity, dragging: false,
  axes: { right: [1, 0, 0], up: [0, 1, 0], back: [0, 0, 1] },
};

/** 降落階段：{ start, from, to }；null = 還在機房裡。 */
let landing = null;

/** 要把半徑 r 的範圍拍進可見區域，鏡頭要離多遠。 */
function distanceFor(r) {
  const { w, h, area } = screen;
  return r * FOCAL / Math.max(0.15, Math.min(area.h / h, area.w / h));
}

function moveCamera(dt) {
  if (landing) {
    const t = easeInOut(span(now - landing.start, 0, LAND_TIME));
    for (const key of Object.keys(landing.to)) {
      camera[key] = key === 'dist'
        ? landing.from.dist * Math.pow(landing.to.dist / landing.from.dist, t)   // 距離用等比例變化，推進感才均勻
        : mix(landing.from[key], landing.to[key], t);
    }
  } else {
    const idle = now - camera.touched;
    const shot = camera.focus < 0 || idle < 4 ? WIDE : MACHINES[camera.focus].shot;
    const k = 1 - Math.exp(-dt * 1.9);
    camera.x += (shot[0] - camera.x) * k;
    camera.y += (shot[1] - camera.y) * k;
    camera.z += (shot[2] - camera.z) * k;
    camera.dist += (distanceFor(shot[3]) - camera.dist) * k;
    if (!camera.dragging && idle > 4) {                    // 停手一陣子，慢慢轉回原本的角度
      camera.dragYaw *= Math.exp(-dt * 0.8);
      camera.dragPitch *= Math.exp(-dt * 0.8);
    }
    const yaw = REST.yaw + Math.sin(now * 0.16) * 0.16 + camera.dragYaw;
    const pitch = clamp(REST.pitch + Math.sin(now * 0.11) * 0.04 + camera.dragPitch, 0.32, 1.35);
    const quick = camera.dragging ? 1 - Math.exp(-dt * 18) : k;
    camera.yaw += (yaw - camera.yaw) * quick;
    camera.pitch += (pitch - camera.pitch) * quick;
    const { w, h, area } = screen;
    camera.offsetX = (area.x + area.w / 2) / w * 2 - 1;
    camera.offsetY = 1 - (area.y + area.h / 2) / h * 2;
  }
  const [cy, sy, cp, sp] = [Math.cos(camera.yaw), Math.sin(camera.yaw), Math.cos(camera.pitch), Math.sin(camera.pitch)];
  camera.axes = { right: [cy, 0, sy], up: [sy * sp, cp, -cy * sp], back: [-sy * cp, sp, cy * cp] };
}

const LAND_TIME = 1.15;

/**
 * 載入完成：鏡頭轉到課表正上方，讓底板剛好疊在主畫面週課表的位置。
 * @param {{x:number,y:number,w:number,h:number}|null} rect 主畫面課表格子的位置（CSS 像素）；null 表示不在畫面內
 */
function land(rect) {
  const { w, h, area } = screen;
  const target = rect || { x: area.x + area.w * 0.2, y: area.y + area.h * 0.2, w: area.w * 0.6, h: area.h * 0.6 };
  const boardW = BOARD.cw * 5;
  const boardD = BOARD.ch * 10;
  const gap = FOCAL * (boardD / 2) * h / target.h;                 // 鏡頭離底板多遠，底板高度才會等於 target.h
  camera.yaw = Math.atan2(Math.sin(camera.yaw), Math.cos(camera.yaw));   // 換算到 ±180 度，回正時走近的方向
  const from = { ...camera };
  landing = {
    start: now,
    from,
    to: {
      x: BOARD.x + boardW / 2, y: BOARD.y, z: BOARD.z + boardD / 2,
      dist: gap, yaw: 0, pitch: Math.PI / 2,
      scaleX: (target.w / w) * (w / h) * gap / (FOCAL * boardW / 2),
      offsetX: (target.x + target.w / 2) / w * 2 - 1,
      offsetY: 1 - (target.y + target.h / 2) / h * 2,
    },
  };
  bubbles = [];
}

/** 視角 × 投影矩陣（欄優先排列，WebGL 的規定）。 */
function viewProjection() {
  const { right, up, back } = camera.axes;
  const at = [camera.x, camera.y, camera.z];
  const dot = (v) => -(v[0] * at[0] + v[1] * at[1] + v[2] * at[2]);
  const near = 1;
  const far = 400;
  const fx = FOCAL * screen.h / screen.w;
  const a = (near + far) / (near - far);
  const b = 2 * near * far / (near - far);
  const tz = dot(back) - camera.dist;
  const out = new Float32Array(16);
  for (let i = 0; i < 3; i++) {
    out[i * 4] = fx * right[i];
    out[i * 4 + 1] = FOCAL * up[i];
    out[i * 4 + 2] = a * back[i];
    out[i * 4 + 3] = -back[i];
  }
  out[12] = fx * dot(right);
  out[13] = FOCAL * dot(up);
  out[14] = a * tz + b;
  out[15] = -tz;
  return out;
}

/** 畫面上的一點對應到地板的哪裡，點擊丟選課單用。 */
function floorAt(px, py) {
  const { right, up, back } = camera.axes;
  const dx = ((px / screen.w * 2 - 1) - camera.offsetX) * screen.w / screen.h / FOCAL;
  const dy = ((1 - py / screen.h * 2) - camera.offsetY) / FOCAL;
  const dir = [0, 1, 2].map((i) => right[i] * dx + up[i] * dy - back[i]);
  const eye = [camera.x + back[0] * camera.dist, camera.y + back[1] * camera.dist, camera.z + back[2] * camera.dist];
  if (dir[1] > -0.01) return null;
  const t = -eye[1] / dir[1];
  return { x: eye[0] + dir[0] * t, z: eye[2] + dir[2] * t };
}

// ============================================================
// WebGL
// ============================================================

/** 兩支著色器共用：網點變淡（4 × 4 的 Bayer 矩陣）與遠處淡出。 */
const GLSL_COMMON = `#version 300 es
precision highp float;
uniform vec3 uPal[10];
uniform vec4 uFog;     // 淡出中心 x、z，開始與結束的距離
uniform float uCell;   // 一個網點佔幾個像素
float bayer(vec2 p) {
  ivec2 i = ivec2(mod(floor(p / uCell), 4.0));
  int m[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);
  return (float(m[i.y * 4 + i.x]) + 0.5) / 16.0;
}
float fog(vec3 p) { return smoothstep(uFog.z, uFog.w, length(p.xz - uFog.xy)); }
`;

const BOX_VS = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec2 aUv;
layout(location=3) in vec3 iX;
layout(location=4) in vec3 iY;
layout(location=5) in vec3 iZ;
layout(location=6) in vec3 iAt;
layout(location=7) in vec4 iColor;
layout(location=8) in vec4 iGlyph;
layout(location=9) in vec3 iFit;
uniform mat4 uView;
uniform vec4 uFrame;   // 把畫面中心移到可見區域：縮放 xy、位移 zw
out vec3 vNormal; out vec3 vLocal; out vec3 vWorld; out vec2 vUv;
flat out vec4 vColor; flat out vec4 vGlyph; flat out vec3 vFit;
void main() {
  vec3 world = iX * aPos.x + iY * aPos.y + iZ * aPos.z + iAt;
  gl_Position = uView * vec4(world, 1.0);
  gl_Position.xy = gl_Position.xy * uFrame.xy + uFrame.zw * gl_Position.w;
  vNormal = normalize(iX) * aNormal.x + normalize(iY) * aNormal.y + normalize(iZ) * aNormal.z;
  vLocal = aNormal; vWorld = world; vUv = aUv;
  vColor = iColor; vGlyph = iGlyph; vFit = iFit;
}`;

const BOX_FS = GLSL_COMMON + `
in vec3 vNormal; in vec3 vLocal; in vec3 vWorld; in vec2 vUv;
flat in vec4 vColor; flat in vec4 vGlyph; flat in vec3 vFit;
uniform sampler2D uText;
out vec4 outColor;
void main() {
  if (vColor.w < bayer(gl_FragCoord.xy)) discard;
  bool top = vLocal.y > 0.5;
  bool front = vLocal.z > 0.5;
  vec3 base = uPal[int(top ? vColor.x : vColor.y)];
  vec3 edge = uPal[int(vColor.z)];

  // 沒有光源計算：每個方向固定一個明暗。淺色的面只壓一點點，免得變成灰色
  float shade = vNormal.y > 0.7 ? 1.0 : vNormal.z > 0.7 ? 0.92 : abs(vNormal.x) > 0.7 ? 0.74 : 0.84;
  float light = dot(base, vec3(0.3, 0.6, 0.1));
  vec3 color = base * mix(shade, 1.0, light * 0.62);

  // 邊線固定約 1 個像素寬；面太小時淡掉，遠處才不會糊成一團黑
  vec2 w = fwidth(vUv);
  vec2 px = min(vUv, 1.0 - vUv) / max(w, 1e-5);
  float size = min(1.0 / max(w.x, 1e-5), 1.0 / max(w.y, 1e-5));
  float thick = uCell * 0.8;
  float line = (1.0 - smoothstep(thick - 0.6, thick + 0.6, min(px.x, px.y))) * smoothstep(3.0, 9.0, size);

  if (vFit.z > 2.5 && top) {                              // 課表底板：5 × 10 格線
    vec2 g = vUv * vFit.xy;
    vec2 near = abs(g - floor(g + 0.5)) / max(fwidth(g), 1e-5);
    color = mix(color, uPal[9], 1.0 - smoothstep(0.2, 1.0, min(near.x, near.y)));
  }

  float ink = 0.0;
  bool here = vFit.z > 1.5 ? top : vFit.z > 0.5 ? front : top;
  if (vFit.x > 0.0 && vFit.z < 2.5 && here) {
    vec2 t = (vUv - 0.5) * vFit.xy + 0.5;
    ink = texture(uText, mix(vGlyph.xy, vGlyph.zw, t)).r;
    if (t.x < 0.0 || t.x > 1.0 || t.y < 0.0 || t.y > 1.0) ink = 0.0;
  }
  if (vFit.z > 1.5 && vFit.z < 2.5) {                     // 地板文字：只有字，沒有底
    if (!top) discard;
    outColor = vec4(edge, ink * (1.0 - fog(vWorld)));
    return;
  }
  color = mix(color, edge, max(line, ink));
  outColor = vec4(mix(color, uPal[0], fog(vWorld)), 1.0);
}`;

const FLOOR_VS = `#version 300 es
layout(location=0) in vec2 aPos;
uniform mat4 uView; uniform vec4 uFrame; uniform vec2 uCenter;
out vec3 vWorld;
void main() {
  vWorld = vec3(aPos.x * 90.0 + uCenter.x, 0.0, aPos.y * 90.0 + uCenter.y);
  gl_Position = uView * vec4(vWorld, 1.0);
  gl_Position.xy = gl_Position.xy * uFrame.xy + uFrame.zw * gl_Position.w;
}`;

const FLOOR_FS = GLSL_COMMON + `
in vec3 vWorld;
uniform vec4 uRipple[8];   // x、z、經過秒數、顏色編號
uniform float uGrid;       // 格線濃度，降落時淡掉
out vec4 outColor;
void main() {
  vec3 color = uPal[0];
  // 波紋以整格地磚為單位往外擴，方形的，不是圓的
  vec2 tile = floor(vWorld.xz) + 0.5;
  for (int i = 0; i < 8; i++) {
    vec4 r = uRipple[i];
    if (r.z < 0.0 || r.z > 0.9) continue;
    vec2 d = abs(tile - floor(r.xy) - 0.5);
    float band = 1.0 - smoothstep(0.0, 1.3, abs(max(d.x, d.y) - r.z * 9.0));
    color = mix(color, uPal[int(r.w)], band * (1.0 - r.z / 0.9) * 0.9 * uGrid);
  }
  vec2 w = fwidth(vWorld.xz);
  vec2 near = abs(vWorld.xz - floor(vWorld.xz + 0.5)) / max(w, vec2(1e-5));
  float line = (1.0 - smoothstep(0.2, 1.1, min(near.x, near.y))) * (1.0 - smoothstep(0.12, 0.4, max(w.x, w.y)));
  color = mix(color, uPal[9], line * uGrid);
  outColor = vec4(mix(color, uPal[0], fog(vWorld)), 1.0);
}`;

let gl = null;
let canvas = null;
let dpr = 1;
let boxes = null;     // { program, vao, buffer, u }
let floor = null;     // { program, vao, u }
const palette = new Float32Array(30);

/** 編譯一支程式，並查好所有 uniform 的位置。 */
function program(vs, fs) {
  const p = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(p, shader);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const u = {};
  for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) {
    const name = gl.getActiveUniform(p, i).name.replace('[0]', '');
    u[name] = gl.getUniformLocation(p, name);
  }
  return { program: p, u };
}

/** 單位立方體：6 個面，每面 2 個三角形；每個頂點是 位置 3 + 法線 3 + 面上座標 2。 */
function cubeVertices() {
  // [法線, 面上座標 u 的方向, v 的方向]；v 往下，文字才不會顛倒
  const faces = [
    [[0, 1, 0], [1, 0, 0], [0, 0, 1]], [[0, -1, 0], [1, 0, 0], [0, 0, -1]],
    [[0, 0, 1], [1, 0, 0], [0, -1, 0]], [[0, 0, -1], [-1, 0, 0], [0, -1, 0]],
    [[1, 0, 0], [0, 0, -1], [0, -1, 0]], [[-1, 0, 0], [0, 0, 1], [0, -1, 0]],
  ];
  const out = [];
  for (const [n, u, v] of faces) {
    for (const [a, b] of [[0, 0], [0, 1], [1, 1], [0, 0], [1, 1], [1, 0]]) {
      for (let i = 0; i < 3; i++) out.push(n[i] * 0.5 + u[i] * (a - 0.5) + v[i] * (b - 0.5));
      out.push(...n, a, b);
    }
  }
  return new Float32Array(out);
}

function setupGl() {
  gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
  if (!gl) return false;
  boxes = program(BOX_VS, BOX_FS);
  floor = program(FLOOR_VS, FLOOR_FS);

  const attribute = (location, size, stride, offset, perBox) => {
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, size, gl.FLOAT, false, stride * 4, offset * 4);
    if (perBox) gl.vertexAttribDivisor(location, 1);
  };
  boxes.vao = gl.createVertexArray();
  gl.bindVertexArray(boxes.vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, cubeVertices(), gl.STATIC_DRAW);
  attribute(0, 3, 8, 0);
  attribute(1, 3, 8, 3);
  attribute(2, 2, 8, 6);
  boxes.buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, boxes.buffer);
  [[3, 3, 0], [4, 3, 3], [5, 3, 6], [6, 3, 9], [7, 4, 12], [8, 4, 16], [9, 3, 20]]
    .forEach(([location, size, offset]) => attribute(location, size, STRIDE, offset, true));

  floor.vao = gl.createVertexArray();
  gl.bindVertexArray(floor.vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
  attribute(0, 2, 2, 0);

  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());       // 文字送來之前先用 1 × 1 的黑點頂著
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  gl.enable(gl.CULL_FACE);
  return true;
}

/** 換上 app.js 畫好的文字貼圖。 */
function setText(bitmap, places) {
  glyphs = places;
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  const sharp = gl.getExtension('EXT_texture_filter_anisotropic');   // 地板上的字是斜著看的，要靠這個才清楚
  if (sharp) gl.texParameterf(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, 8);
  bitmap.close();
}

/** 兩支程式共用的 uniform。 */
function useProgram(p, view) {
  gl.useProgram(p.program);
  gl.bindVertexArray(p.vao);
  gl.uniformMatrix4fv(p.u.uView, false, view);
  gl.uniform4f(p.u.uFrame, camera.scaleX, camera.scaleY, camera.offsetX, camera.offsetY);
  gl.uniform3fv(p.u.uPal, palette);
  const reach = Math.max(24, camera.dist * 0.42);
  gl.uniform4f(p.u.uFog, camera.x, camera.z, reach * 0.75, reach * 1.5);
  if (p.u.uCell) gl.uniform1f(p.u.uCell, Math.max(1, dpr));
}

/** 把目前累積的方塊送到顯示卡畫出來，然後清空。 */
function flush(view) {
  if (!count) return;
  useProgram(boxes, view);
  gl.bindBuffer(gl.ARRAY_BUFFER, boxes.buffer);
  gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, count * STRIDE), gl.STREAM_DRAW);
  gl.drawArraysInstanced(gl.TRIANGLES, 0, 36, count);
  count = 0;
}

function draw() {
  roomAlpha = landing ? 1 - span(now - landing.start, 0, LAND_TIME * 0.6) : 1;
  const view = viewProjection();
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.clearColor(palette[0], palette[1], palette[2], 1);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

  gl.disable(gl.DEPTH_TEST);
  useProgram(floor, view);
  gl.uniform2f(floor.u.uCenter, camera.x, camera.z);
  gl.uniform1f(floor.u.uGrid, roomAlpha);
  const waves = new Float32Array(32).fill(-1);
  ripples.forEach((r, i) => waves.set([r.x, r.z, now - r.start, r.color], i * 4));
  gl.uniform4fv(floor.u.uRipple, waves);
  gl.disable(gl.CULL_FACE);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  gl.enable(gl.CULL_FACE);

  gl.enable(gl.DEPTH_TEST);
  drawRoom();
  flush(view);
  gl.disable(gl.DEPTH_TEST);
  drawBubbles();
  flush(view);
}

// ============================================================
// 主迴圈，以及和 app.js 之間的訊息
// ============================================================

let lastFrame = 0;
let still = false;                        // 使用者設定「減少動態效果」：只畫一張靜止的全景
let done = false;

function frame(time) {
  const dt = Math.min(0.05, (time - lastFrame) / 1000 || 0);
  lastFrame = time;
  if (!frozen) step(dt * hurry);
  moveCamera(dt);
  draw();
  if (landing && now - landing.start > LAND_TIME) {
    done = true;
    postMessage({ type: 'landed' });
  }
  if (!done) requestAnimationFrame(frame);
}

/** 靜止畫面：先在背後把模擬快轉 16 秒，讓機房看起來正在運作，再畫一張。 */
function drawStill() {
  if (now === 0) {
    MACHINES.forEach((m, i) => { poweredAt[i] = 0; });
    progress = 100;
    for (let i = 0; i < 16 * 60; i++) step(1 / 60);
    bubbles = [];
    Object.assign(camera, { focus: -1, x: WIDE[0], y: WIDE[1], z: WIDE[2] });
  }
  camera.dist = distanceFor(WIDE[3]);
  moveCamera(0);
  draw();
}

/** 需要 app.js 幫忙畫成貼圖的文字。網頁字體只有主執行緒拿得到，所以要請它畫。 */
function wantedText() {
  const mono = ['front', 'rear', 'offer()', 'poll()', 'pop()', 'clear()', 'retainAll() = []'];
  const seen = new Set();
  for (const r of REQUESTS) {
    const hits = r.slots.filter((slot) => seen.has(slot));
    if (hits.length) mono.push(`retainAll() = [${hits.join(', ')}]`);
    else if (!r.undo) r.slots.forEach((slot) => seen.add(slot));
    mono.push(`get("${r.code}")`, `push(ADD ${r.code})`, `add(${r.code})`, `ADD ${r.code}`);
  }
  return {
    display: MACHINES.map((m) => m.name),
    mono: [...new Set([...mono, ...DRAWER_CODES, ...MACHINES.map((m) => m.note), ...'一二三四五'])],
  };
}

/** 各種訊息的處理方式；名稱對應 app.js 送來的 type。 */
const handlers = {
  init(msg) {
    canvas = msg.canvas;
    still = msg.still;
    handlers.theme(msg);
    if (!setupGl()) return postMessage({ type: 'unsupported' });
    handlers.resize(msg);
    postMessage({ type: 'text', wanted: wantedText() });
    camera.dist = distanceFor(MACHINES[MAP].shot[3]) * 1.7;     // 開場從遠一點推進到第一台機器
    if (!still) requestAnimationFrame(frame);
  },
  theme({ colors }) { palette.set(colors); if (still && gl) drawStill(); },
  resize(msg) {
    screen = msg.screen;
    dpr = msg.dpr;
    canvas.width = Math.round(screen.w * dpr);
    canvas.height = Math.round(screen.h * dpr);
    if (still) drawStill();
  },
  text({ bitmap, places }) { setText(bitmap, places); if (still) drawStill(); },
  progress({ value }) { progress = value; },
  power({ machine }) {
    if (still || isOn(machine)) return;
    poweredAt[machine] = now;
    ripple(MACHINES[machine].shot[0], MACHINES[machine].shot[2]);
  },
  focus({ machine }) { camera.focus = machine; },
  hurry() { hurry = 1.5; },
  fail() { frozen = true; bubbles = []; palette.copyWithin(C.violet * 3, C.alert * 3, C.alert * 3 + 3); if (still) drawStill(); },
  drag({ dx, dy }) {
    camera.dragging = true;
    camera.touched = now;
    camera.dragYaw = clamp(camera.dragYaw + dx * 0.004, -1, 1);   // 不讓人繞到機櫃背後，會擋住視線
    camera.dragPitch = clamp(camera.dragPitch + dy * 0.004, -0.5, 0.75);
  },
  drop() { camera.dragging = false; camera.touched = now; },
  click({ x, y }) {
    const at = floorAt(x, y);
    if (!at || frozen || still || dropped.length >= 6) return;
    dropped.push(Object.assign(takeRequest(), { x: clamp(at.x, -20, 20), z: clamp(at.z, -14, 16) }));
    fly(0.35, () => {}, () => ripple(at.x, at.z, C.violet));
  },
  ready() {
    MACHINES.forEach((m, i) => { if (!isOn(i)) poweredAt[i] = now; });
    progress = 100;
    camera.focus = -1;
    MACHINES.forEach((m) => ripple(m.shot[0], m.shot[2], C.lime));
  },
  land({ rect }) { land(rect); },
};

self.onmessage = (e) => handlers[e.data.type](e.data);
