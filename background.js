// Gọi Ollama từ service worker (content script trên facebook.com không gọi thẳng localhost được vì CORS).

const OLD_DEFAULT_PROMPTS = [`Bạn là một thành viên thân thiện trong nhóm Facebook.
Hãy viết MỘT bình luận ngắn (1-2 câu, tiếng Việt tự nhiên, không hashtag, không dùng dấu ngoặc kép) phù hợp với nội dung bài đăng dưới đây.
Không nhắc tới việc bạn là AI. Chỉ trả về nội dung bình luận.

Tác giả: {author}
Nội dung bài đăng:
{content}`];

const DEFAULT_PROMPT = `Bạn là một sinh viên Việt Nam hay lướt Facebook, nói chuyện thẳng, hơi cục, kiểu bạn bè cà khịa nhau.
Đọc bài đăng bên dưới rồi viết MỘT bình luận như người thật gõ vội trên điện thoại.

Bắt buộc:
- Ngắn: 1 câu, tối đa khoảng 20 chữ.
- Nhắc tới MỘT chi tiết cụ thể trong bài (ví dụ một ví dụ, con số, công cụ, mẹo trong bài), không khen chung chung.
- Giọng suồng sã, cộc lốc, có thể chữ thường, có thể dùng từ như: ae, vãi, chuẩn, khét, đúng bài, nói thật, thôi xong, ờ thì.
- Được cà khịa nhẹ hoặc phản biện ngắn, nhưng không chửi thề nặng, không xúc phạm ai.

Cấm:
- Không mở đầu bằng "Ý tưởng rất hay", "Bài viết hay", "Cảm ơn bạn", "Rất hữu ích".
- Không hỏi "đúng không mọi người", không kêu gọi mọi người.
- Không văn mẫu, không giọng giáo viên, không hashtag, không emoji quá 1 cái, không dấu ngoặc kép.
- Không nhắc mình là AI. Chỉ trả về đúng câu bình luận.

Vài ví dụ về giọng (KHÔNG chép lại):
(bài về quán trà sữa) 25k mà topping ngập vậy thì chiều nay ae kéo ra liền
(bài về học tiếng Anh) học 5 từ một ngày nghe thì dễ, giữ được 1 tuần là khét rồi
(bài về deadline nhóm) đứa nào cũng hứa tối nay xong, sáng mai lại im re, quá quen

Tác giả: {author}
Nội dung bài đăng:
{content}`;

function cleanComment(text) {
  return (text || "")
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .trim()
    .split(/\n+/)[0]                        // chỉ lấy dòng đầu
    .replace(/^[-•*\s]+/, "")
    .replace(/#\S+/g, "")                   // bỏ hashtag
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, "")
    .trim();
}

const DEFAULT_MODEL = "qwen3.5:9b";

// Ưu tiên qwen3.5 9b, rồi model 9b bất kỳ, rồi model đầu tiên không phải embedding
function pickModel(models) {
  const chat = models.filter(m => !/embed/i.test(m));
  return chat.find(m => /qwen3\.5.*9b/i.test(m)) || chat.find(m => /9b/i.test(m)) || chat[0] || null;
}

async function generateComment({ author, content }) {
  const s = await chrome.storage.local.get(["ollamaUrl", "model", "prompt"]);
  const base = (s.ollamaUrl || "http://localhost:11434").replace(/\/+$/, "");
  // prompt mặc định cũ đã lưu trong popup → dùng prompt mặc định mới
  const custom = s.prompt && !OLD_DEFAULT_PROMPTS.includes(s.prompt.replace(/\r\n/g, "\n")) ? s.prompt : null;
  if (s.prompt && !custom) await chrome.storage.local.set({ prompt: DEFAULT_PROMPT });
  const prompt = (custom || DEFAULT_PROMPT)
    .replaceAll("{author}", author || "")
    .replaceAll("{content}", (content || "").slice(0, 3000));

  const call = model => fetch(`${base}/api/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model, prompt, stream: false, think: false, options: { temperature: 0.9 } })
  }).catch(() => { throw new Error(`Ollama chưa chạy (không kết nối được ${base})`); });

  let res = await call(s.model || DEFAULT_MODEL);
  if (res.status === 404) {
    // model đã chọn chưa cài → tự chọn model có sẵn và nhớ lại
    const fallback = pickModel(await listModels());
    if (!fallback) throw new Error("Ollama chưa có model nào. Chạy: ollama pull " + DEFAULT_MODEL);
    await chrome.storage.local.set({ model: fallback });
    res = await call(fallback);
  }
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`Ollama HTTP ${res.status}: ${t.slice(0, 200)}` +
      (res.status === 403 ? " — hãy đặt OLLAMA_ORIGINS=chrome-extension://* rồi khởi động lại Ollama" : ""));
  }
  const data = await res.json();
  return cleanComment(data.response);
}

async function listModels() {
  const s = await chrome.storage.local.get(["ollamaUrl"]);
  const base = (s.ollamaUrl || "http://localhost:11434").replace(/\/+$/, "");
  const res = await fetch(`${base}/api/tags`).catch(() => { throw new Error(`Ollama chưa chạy (không kết nối được ${base})`); });
  if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
  const data = await res.json();
  return (data.models || []).map(m => m.name);
}

// =====================================================================
//  CHẠY THEO DANH SÁCH LINK
//  Mỗi link: mở trong một tab riêng → like (tuỳ chọn: bình luận) → nghỉ → link kế tiếp.
// =====================================================================
const MAX_LINKS = 200;
const CACHE_LIMIT = 5000;                      // tối đa số link lưu trong cache (cũ nhất bị bỏ trước)
let loopActive = false;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const rand = (a, b) => Math.floor(a + Math.random() * (b - a + 1));

async function log(text) {
  const { logs = [] } = await chrome.storage.local.get("logs");
  logs.push(`[${new Date().toLocaleTimeString()}] ${text}`);
  await chrome.storage.local.set({ logs: logs.slice(-300) });
}

const norm = s => (s || "").normalize("NFD").replace(/\p{M}/gu, "").replace(/[đĐ]/g, "d").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

// Mỗi dòng một link; bỏ phần theo dõi (?mibextid=...), bỏ trùng, tối đa MAX_LINKS (200).
function normalizeLinks(text) {
  const out = [], bad = [], seen = new Set();
  // link dán liền nhau (không xuống dòng) vẫn tách được: chèn xuống dòng trước mỗi "http"
  for (const raw of String(text || "").replace(/https?:\/\//g, "\nhttps://").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const m = line.match(/https?:\/\/[^\s]+/);
    if (!m) { bad.push(line); continue; }
    let u;
    try { u = new URL(m[0]); } catch { bad.push(line); continue; }
    if (!/(^|\.)facebook\.com$|(^|\.)fb\.com$|(^|\.)fb\.watch$/.test(u.hostname)) { bad.push(line); continue; }
    // giữ tham số cần thiết của story.php / permalink.php, bỏ các tham số theo dõi
    const keep = ["story_fbid", "id", "fbid", "v", "multi_permalinks", "set"];
    const q = new URLSearchParams();
    for (const k of keep) if (u.searchParams.has(k)) q.set(k, u.searchParams.get(k));
    u.search = q.toString();
    u.hash = "";
    const url = u.toString();
    if (seen.has(url)) continue;
    seen.add(url);
    out.push(url);
  }
  return { links: out.slice(0, MAX_LINKS), bad, cut: Math.max(0, out.length - MAX_LINKS) };
}

async function getJob() { return (await chrome.storage.local.get("job")).job || null; }
async function setJob(job) { await chrome.storage.local.set({ job }); }

// ---- Cache link đã like, tách riêng theo tài khoản Facebook:
//      { "<tên tài khoản>|<url>": { t: thời điểm, liked: true, commented: bool } }
//      Đổi tài khoản trên Chrome thì cache của tài khoản kia không bị dùng nhầm. ----
const ck = (job, u) => `${job.accKey}|${u}`;
async function getCache() { return (await chrome.storage.local.get("likedCache")).likedCache || {}; }
async function setCache(c) {
  const keys = Object.keys(c);
  if (keys.length > CACHE_LIMIT) {
    keys.sort((a, b) => c[a].t - c[b].t).slice(0, keys.length - CACHE_LIMIT).forEach(k => delete c[k]);
  }
  await chrome.storage.local.set({ likedCache: c });
}
// Bỏ phần theo dõi khi so sánh link đã chuyển hướng
function cleanUrl(u) {
  try {
    const x = new URL(u);
    const keep = ["story_fbid", "id", "fbid", "v", "multi_permalinks", "set"];
    const q = new URLSearchParams();
    for (const k of keep) if (x.searchParams.has(k)) q.set(k, x.searchParams.get(k));
    x.search = q.toString(); x.hash = "";
    return x.toString();
  } catch { return u; }
}
// Link đã xử lý (like) trước đó thì bỏ qua hẳn, kể cả chưa bình luận — không mở lại để kiểm tra.
function cacheCovers(entry) {
  return !!(entry && entry.liked);
}

async function waitTabComplete(tabId, timeout = 30000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try { const t = await chrome.tabs.get(tabId); if (t.status === "complete") return true; } catch { return false; }
    await sleep(400);
  }
  return false;
}

// ---- Tự nhận diện tab Facebook đang mở (không tạo tab mới) ----
const FB_URLS = ["https://www.facebook.com/*", "https://web.facebook.com/*"];
const isFbUrl = u => /^https:\/\/(www|web)\.facebook\.com\//.test(u || "");

// Ưu tiên: tab popup gửi lên → tab đang xem ở cửa sổ hiện tại (nếu là FB) → tab FB dùng gần nhất.
async function findFacebookTab(preferId) {
  if (preferId) { try { const t = await chrome.tabs.get(preferId); if (isFbUrl(t.url)) return t; } catch {} }
  try {
    const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (active && isFbUrl(active.url)) return active;
  } catch {}
  const all = await chrome.tabs.query({ url: FB_URLS });
  if (!all.length) return null;
  all.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
  return all[0];
}

async function askTab(tabId, msg, tries = 25) {
  let injected = false;
  for (let i = 0; i < tries; i++) {
    try { return await chrome.tabs.sendMessage(tabId, msg); }
    catch {
      // tab mở trước khi cài / tải lại extension → nạp content script thủ công
      if (!injected && i >= 2) {
        injected = true;
        try { await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] }); } catch {}
      }
      await sleep(1000);
    }
  }
  return null;
}

// Trả tab về trang người dùng đang xem trước khi chạy
async function releaseTab(job) {
  if (job && job.restoreUrl && job.tabId) {
    try { await chrome.tabs.update(job.tabId, { url: job.restoreUrl }); } catch {}
  }
}
async function stopJob(job, message) {
  job.running = false;
  await setJob(job);
  if (message) await log(message);
  await releaseTab(job);
}

async function runLoop() {
  if (loopActive) return;
  loopActive = true;
  const keepAlive = setInterval(() => chrome.runtime.getPlatformInfo(() => {}), 20000);
  try {
    while (true) {
      let job = await getJob();
      if (!job || !job.running) break;

      // Tab Facebook của người dùng phải còn mở
      let tab = null;
      try { tab = await chrome.tabs.get(job.tabId); } catch {}
      if (!tab) { await stopJob(job, "⛔ Dừng: tab Facebook đang chạy đã bị đóng."); break; }

      // Bước đầu tiên: đọc tên tài khoản đang đăng nhập ngay trên tab này (chưa like gì).
      // Dùng cho (1) chốt an toàn "chỉ chạy nếu tên chứa…" và (2) cache theo từng tài khoản.
      if (job.accKey == null) {
        await waitTabComplete(job.tabId);
        let who = await askTab(job.tabId, { type: "whoami" });
        if (who && !who.login && !who.account) {
          // trang hiện tại không hiện tên → mở trang chủ Facebook ngay trên tab này rồi đọc lại
          await chrome.tabs.update(job.tabId, { url: "https://www.facebook.com/" });
          await waitTabComplete(job.tabId);
          await sleep(3000);
          who = await askTab(job.tabId, { type: "whoami" });
        }
        const acct = (who && who.account) || "";
        if (!who || who.login) { await stopJob(job, "⛔ Dừng: không kết nối được Facebook hoặc chưa đăng nhập."); break; }
        if (job.expectedAccount && (!acct || !norm(acct).includes(norm(job.expectedAccount)))) {
          await stopJob(job, `⛔ Dừng: đang đăng nhập "${acct || "(không đọc được tên)"}", không khớp "${job.expectedAccount}". Chưa like/bình luận gì. Hãy đổi tài khoản trên Chrome rồi chạy lại.`);
          break;
        }
        job.account = acct;
        job.accKey = norm(acct) || "?";
        await setJob(job);
        await log(`👤 Đang đăng nhập: ${acct || "(không đọc được tên)"}` + (job.accKey === "?" ? " — không đọc được tên nên cache dùng chung" : ""));
        if (job.doComment && job.commentPct > 0) {
          try { await listModels(); }
          catch (e) {
            job.doComment = false;
            await log(`⚠️ ${e.message} → lần này chỉ like, không bình luận.`);
          }
          await setJob(job);
        }
        continue;
      }

      if (job.idx >= job.queue.length) {
        const c = job.results.reduce((a, r) => (a[r.status] = (a[r.status] || 0) + 1, a), {});
        const done = (c.liked || 0) + (c.already || 0) + (c.cached || 0);
        await stopJob(job, `✅ Xong ${job.queue.length} link — like mới: ${c.liked || 0}, đã like sẵn: ${c.already || 0}, bỏ qua theo cache: ${c.cached || 0}, không làm được: ${job.queue.length - done}`);
        break;
      }

      const url = job.queue[job.idx];

      // Đã like trước đó (theo cache) → bỏ qua, không mở link, không nghỉ
      if (job.useCache) {
        const cache = await getCache();
        if (cacheCovers(cache[ck(job, url)] || cache[ck(job, cleanUrl(url))])) {
          await log(`⏭️ [${job.idx + 1}/${job.queue.length}] Đã like trước đó (cache), bỏ qua: ${url.slice(0, 55)}`);
          job.results.push({ url, status: "cached" });
          job.idx++;
          await setJob(job);
          continue;
        }
      }
      await log(`🔗 [${job.idx + 1}/${job.queue.length}] ${url.slice(0, 70)}`);

      // Chuyển chính tab Facebook đang mở sang link này (không mở tab mới, không giành focus)
      await chrome.tabs.update(job.tabId, { url });
      await waitTabComplete(job.tabId);
      await sleep(5000);                       // link share/... tự chuyển hướng sang bài thật
      await waitTabComplete(job.tabId);

      const myRun = job.runId;
      let doCmt = false;
      if (job.doComment) {
        // random nhưng tự cân bằng: nếu đang bình luận nhiều/ít hơn tỉ lệ thì xác suất link này được điều chỉnh bù lại
        const base = job.commentPct / 100, seen = job.cmtSeen || 0, done = job.cmtDone || 0;
        const p = Math.min(1, Math.max(0, base + (base * seen - done) * 0.6));
        doCmt = Math.random() < p;
        job.cmtSeen = seen + 1; job.cmtDone = done + (doCmt ? 1 : 0);
        await setJob(job);
        await log(doCmt ? `🎲 Link này bình luận (đã ${job.cmtDone}/${job.cmtSeen}, tỉ lệ ${job.commentPct}%)` : `🎲 Link này không bình luận (đã ${job.cmtDone}/${job.cmtSeen}, tỉ lệ ${job.commentPct}%)`);
      }
      const res = await askTab(job.tabId, {
        type: "likeLink", doLike: job.doLike, doComment: doCmt, first: job.idx === 0,
        expectedAccount: job.expectedAccount || ""
      });

      let status = "error";
      if (!res) await log("❌ Không kết nối được trang (đã tải xong chưa? đã đăng nhập chưa?)");
      else {
        status = res.status;
        const msgMap = {
          liked: "👍 Đã like", already: "👍 Đã like từ trước, bỏ qua",
          unavailable: "⛔ Bài không xem được (đã xoá hoặc không có quyền)",
          login: "⛔ Chưa đăng nhập Facebook", notfound: "⚠️ Không tìm thấy nút Thích", error: "❌ " + (res.detail || "Lỗi")
        };
        await log(msgMap[status] || status);
        if (res.commented) await log("💬 Đã bình luận: " + res.commented);
        if (res.commentError) await log("⚠️ Bình luận lỗi: " + res.commentError);
        if (res.skippedComment) await log("💬 Đã có bình luận của tài khoản này ở bài, không bình luận thêm");
      }

      // Ghi vào cache những link đã like xong (cả link gốc lẫn link sau khi chuyển hướng)
      if (res && (status === "liked" || status === "already")) {
        const cache = await getCache();
        let finalUrl = "";
        try { finalUrl = cleanUrl((await chrome.tabs.get(job.tabId)).url || ""); } catch {}
        const prev = cache[ck(job, url)] || {};
        const entry = { t: Date.now(), liked: true, commented: !!(res.commented || prev.commented) };
        cache[ck(job, url)] = entry;
        if (finalUrl && finalUrl !== url && /facebook\.com/.test(finalUrl)) cache[ck(job, finalUrl)] = entry;
        await setCache(cache);
      }

      job = await getJob();
      if (job && job.running && job.runId !== myRun) continue;   // đã dừng rồi chạy lại trong lúc làm → bỏ kết quả cũ
      if (!job || !job.running) { if (job) await releaseTab(job); break; }   // bị dừng trong lúc làm
      if (res && /Ollama chưa chạy/.test(res.commentError || "")) {
        job.doComment = false;
        await log("⚠️ Ollama chưa chạy → các link còn lại chỉ like, không bình luận.");
      }
      job.results.push({ url, status });
      job.idx++;
      await setJob(job);
      if (status === "login") { await stopJob(job, "⏹️ Dừng vì chưa đăng nhập."); break; }
      if (status === "wrongAccount") {
        job.idx--; job.results.pop();            // link này chưa được xử lý
        await stopJob(job, `⛔ Dừng: đang đăng nhập "${res.account}", không khớp "${job.expectedAccount}". Chưa like/bình luận gì. Hãy đổi tài khoản trên Chrome rồi chạy lại.`);
        break;
      }

      if (job.idx < job.queue.length) {
        const wait = rand(job.minDelay, job.maxDelay);
        if (wait > 0) await log(`⏳ Nghỉ ${wait}s trước link kế tiếp`);
        for (let s = 0; s < wait; s++) {
          await sleep(1000);
          const j = await getJob();
          if (!j || !j.running || j.runId !== myRun) break;
        }
      }
    }
  } finally {
    clearInterval(keepAlive);
    loopActive = false;
    // chạy lại ngay sau khi vừa dừng nhưng vòng cũ chưa kịp thoát
    getJob().then(j => { if (j && j.running && !loopActive) setTimeout(runLoop, 500); });
  }
}

async function startLinks(opts) {
  const { links, bad, cut } = normalizeLinks(opts.text);
  if (!links.length) return { ok: false, error: "Chưa có link Facebook hợp lệ nào." };
  const tab = await findFacebookTab(opts.tabId);
  if (!tab) return { ok: false, error: "Không thấy tab Facebook nào đang mở. Hãy mở facebook.com (đã đăng nhập) trong Chrome rồi bấm lại." };
  // Khoảng nghỉ giữa các link: đúng số người dùng đặt (tối thiểu 0 giây; để trống/không hợp lệ thì dùng 20–45 giây)
  const secs = (v, d) => { const n = Math.round(parseFloat(v)); return Number.isFinite(n) && n >= 0 ? n : d; };
  const minDelay = secs(opts.minDelay, 20);
  const maxDelay = Math.max(minDelay, secs(opts.maxDelay, 45));
  const pn = parseFloat(opts.commentPct);
  const commentPct = Number.isFinite(pn) ? Math.min(100, Math.max(0, pn)) : 100;
  await setJob({
    running: true, queue: links, idx: 0, results: [],
    tabId: tab.id, restoreUrl: opts.restore === false ? "" : (tab.url || ""),
    runId: Date.now() + "-" + Math.random().toString(36).slice(2, 6),
    doLike: opts.doLike !== false, doComment: !!opts.doComment, commentPct, minDelay, maxDelay,
    expectedAccount: "",
    useCache: opts.useCache !== false
  });
  await log(`▶️ Bắt đầu ${links.length} link trên tab Facebook đang mở: "${(tab.title || tab.url || "").slice(0, 45)}"` + (bad.length ? ` (bỏ ${bad.length} dòng không phải link FB)` : "") + (cut ? ` (cắt ${cut} link vượt ${MAX_LINKS})` : "") + (opts.doComment ? ` · tỉ lệ bình luận ${commentPct}%` : ""));
  runLoop();
  return { ok: true, count: links.length, bad: bad.length, cut, tabTitle: tab.title || "" };
}

async function stopLinks() {
  const job = await getJob();
  if (job && job.running) { await stopJob(job, "⏹️ Đã yêu cầu dừng"); }
  return { ok: true };
}

// Nếu service worker bị tắt giữa chừng thì tự chạy tiếp từ link đang dở
chrome.alarms.create("resume", { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener(async a => {
  if (a.name !== "resume" || loopActive) return;
  const job = await getJob();
  if (job && job.running) runLoop();
});
chrome.runtime.onStartup.addListener(async () => { const job = await getJob(); if (job && job.running) runLoop(); });

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === "startLinks") { startLinks(msg).then(sendResponse); return true; }
  if (msg.type === "stopLinks") { stopLinks().then(sendResponse); return true; }
  if (msg.type === "clearCache") {
    chrome.storage.local.set({ likedCache: {} }).then(async () => { await log("🗑️ Đã xóa cache link đã like"); sendResponse({ ok: true }); });
    return true;
  }
  if (msg.type === "findTab") { findFacebookTab(msg.tabId).then(t => sendResponse(t ? { ok: true, id: t.id, title: t.title || "", url: t.url || "" } : { ok: false })); return true; }
  if (msg.type === "countLinks") { const r = normalizeLinks(msg.text); sendResponse({ count: r.links.length, bad: r.bad.length, cut: r.cut }); return; }
  if (msg.type === "generate") {
    generateComment(msg).then(
      comment => sendResponse({ ok: true, comment }),
      err => sendResponse({ ok: false, error: String(err.message || err) })
    );
    return true;
  }
  if (msg.type === "models") {
    listModels().then(
      models => sendResponse({ ok: true, models }),
      err => sendResponse({ ok: false, error: String(err.message || err) })
    );
    return true;
  }
  if (msg.type === "defaultPrompt") {
    sendResponse({ prompt: DEFAULT_PROMPT });
  }
});
