// Chạy trên trang bài viết Facebook do background mở theo danh sách link.
// Nhận lệnh "likeLink": tìm nút Thích của bài đang mở, bấm, (tuỳ chọn) bình luận bằng Ollama.
(() => {
  if (window.__falLink) return;
  window.__falLink = true;

  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const rand = (a, b) => Math.floor(a + Math.random() * (b - a + 1));
  const vis = e => e.getClientRects().length > 0;

  // Nút Thích của chính bài viết ("Bày tỏ cảm xúc Thích về bài viết của …"), khác nút Thích của bình luận.
  const POST_LIKE = /^(bày tỏ cảm xúc thích|react with like)/i;
  const PLAIN_LIKE = /^(thích|like)$/i;
  const LIKED = /^(gỡ thích|bỏ thích|remove like)$|^(gỡ|xóa|xoá|thay đổi|bỏ) cảm xúc|^(remove|change) (your )?(reaction|like)/i;

  const inComment = el => !!el.closest('[aria-label^="Bình luận"], [aria-label^="Comment"]');

  // Bài mở trong cửa sổ (dialog) thì lấy cửa sổ đó, không thì lấy vùng chính của trang.
  function getRoot() {
    const dl = [...document.querySelectorAll('[role="dialog"]')]
      .filter(vis).find(d => d.querySelector('[role="textbox"][contenteditable="true"]'));
    return dl || document.querySelector('[role="main"]') || document;
  }
  const buttons = root => [...root.querySelectorAll('[role="button"][aria-label]')].filter(vis);

  function findLike(root) {
    const bs = buttons(root).filter(b => !inComment(b));
    const liked = bs.find(b => LIKED.test(b.getAttribute("aria-label")));
    if (liked) return { state: "liked", el: liked };
    const like = bs.find(b => POST_LIKE.test(b.getAttribute("aria-label"))) ||
                 bs.find(b => PLAIN_LIKE.test(b.getAttribute("aria-label")));
    return like ? { state: "open", el: like } : { state: "none", el: null };
  }

  // Tên tài khoản đang đăng nhập. Ưu tiên mục đầu tiên của thanh "Lối tắt" (luôn là trang cá nhân của mình),
  // rồi tới dòng "Bình luận dưới tên …" hoặc ô "… ơi, bạn đang nghĩ gì thế?".
  function whoAmI() {
    const nav = document.querySelector('[role="navigation"][aria-label="Lối tắt"], [role="navigation"][aria-label="Shortcuts"]');
    if (nav) {
      const a = [...nav.querySelectorAll('a[role="link"]')].map(x => (x.innerText || "").trim()).find(Boolean);
      if (a) return a;
    }
    const t = document.body.innerText;
    let m = t.match(/(?:Bình luận|Trả lời) dưới tên ([^\n]{1,60})/);
    if (m) return m[1].trim();
    m = t.match(/([^\n]{1,30}) ơi, bạn đang nghĩ gì thế\?/);
    if (m) return m[1].trim();
    return "";
  }
  const norm = s => (s || "").normalize("NFD").replace(/\p{M}/gu, "").replace(/[đĐ]/g, "d").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

  function pageProblem() {
    const t = document.body.innerText;
    if (/Bạn hiện không xem được nội dung này|This content isn't available|Nội dung này hiện không hiển thị/.test(t)) return "unavailable";
    if (document.querySelector('input[name="pass"], input[type="password"]') && /đăng nhập|log in/i.test(t.slice(0, 600))) return "login";
    return "";
  }

  // Nhấn thật sự hơn el.click(): đủ chuỗi sự kiện chuột.
  function press(el) {
    el.scrollIntoView({ block: "center" });
    for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
      el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }));
    }
  }

  async function doLike(root) {
    let f = findLike(root);
    if (f.state === "liked") return "already";
    if (f.state === "none") return "notfound";
    f.el.scrollIntoView({ block: "center" });
    f.el.click();
    await sleep(1800);
    if (findLike(getRoot()).state === "liked") return "liked";
    // click thường không ăn → thử lại bằng chuỗi sự kiện đầy đủ
    f = findLike(getRoot());
    if (f.state === "open") { press(f.el); await sleep(1800); }
    return findLike(getRoot()).state === "liked" ? "liked" : "error";
  }

  function postText(root) {
    const m = root.querySelector('[data-ad-preview="message"], [data-ad-comet-preview="message"]');
    if (m && m.innerText.trim()) return m.innerText.trim();
    const xs = [...root.querySelectorAll('div[dir="auto"], span[dir="auto"]')]
      .map(e => e.innerText.trim())
      .filter(x => x.length > 15 && !/^(Bài viết của|Số người tiếp cận|Facebook)/.test(x) && !x.includes("͏"));
    return xs[0] || "";
  }

  async function doComment(root) {
    const content = postText(root);
    const gen = await chrome.runtime.sendMessage({ type: "generate", author: "", content });
    if (!gen || !gen.ok || !gen.comment) return { error: (gen && gen.error) || "Ollama không trả lời" };
    const box = [...root.querySelectorAll('[role="textbox"][contenteditable="true"]')].filter(vis)[0];
    if (!box) return { error: "Không thấy ô bình luận" };
    box.scrollIntoView({ block: "center" });
    box.focus();
    await sleep(rand(400, 900));
    document.execCommand("insertText", false, gen.comment);
    await sleep(rand(1200, 2500));
    const opts = { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true };
    box.dispatchEvent(new KeyboardEvent("keydown", opts));
    box.dispatchEvent(new KeyboardEvent("keypress", opts));
    box.dispatchEvent(new KeyboardEvent("keyup", opts));
    await sleep(3500);
    const ok = getRoot().innerText.includes(gen.comment.slice(0, 25));
    return ok ? { text: gen.comment } : { error: "Đã gõ nhưng chưa thấy bình luận hiện ra" };
  }

  // Tài khoản này đã có bình luận ở bài chưa (tránh bình luận trùng)
  function alreadyCommented(root, account) {
    if (!account) return false;
    const a = norm(account);
    return [...root.querySelectorAll('[aria-label^="Bình luận dưới tên"], [aria-label^="Comment by"]')]
      .some(e => !e.matches('[role="textbox"], [contenteditable]') && !e.querySelector('[contenteditable="true"]') &&
                 norm(e.getAttribute("aria-label")).includes(a));
  }

  async function handle(msg) {
    // chờ giao diện bài viết xuất hiện (tối đa ~20s)
    const end = Date.now() + 20000;
    let root = getRoot(), f = findLike(root), problem = "";
    while (Date.now() < end) {
      problem = pageProblem();
      if (problem) break;
      root = getRoot();
      f = findLike(root);
      if (f.state !== "none") break;
      await sleep(600);
    }
    const account = whoAmI();
    if (problem) return { status: problem, account };
    // Chốt an toàn: chỉ thao tác khi đúng tài khoản người dùng đã nhập
    if (msg.expectedAccount) {
      if (!account) return { status: "wrongAccount", account: "(không đọc được tên)" };
      if (!norm(account).includes(norm(msg.expectedAccount))) return { status: "wrongAccount", account };
    }
    if (f.state === "none") return { status: "notfound", account };

    await sleep(rand(3000, 7000));           // "đọc bài" một lúc rồi mới thao tác
    root = getRoot();

    let status = "already";
    if (msg.doLike !== false) status = await doLike(root);
    if (status === "error") return { status, detail: "Bấm Thích nhưng trạng thái không đổi", account };
    if (status === "notfound") return { status, account };

    const res = { status, account, hadLike: f.state === "liked" };
    if (msg.doComment) {
      if (alreadyCommented(getRoot(), account)) { res.skippedComment = true; return res; }
      await sleep(rand(4000, 8000));         // nghỉ giữa like và bình luận
      const c = await doComment(getRoot());
      if (c.text) res.commented = c.text; else res.commentError = c.error;
    }
    return res;
  }

  // Chỉ đọc tên tài khoản đang đăng nhập (chờ giao diện hiện ra tối đa ~12 giây). Không thao tác gì.
  async function whoami() {
    const end = Date.now() + 12000;
    let account = "";
    while (Date.now() < end) {
      if (pageProblem() === "login") return { account: "", login: true };
      account = whoAmI();
      if (account) break;
      await sleep(600);
    }
    return { account, login: false };
  }


  // ================= Nút nổi + bảng điều khiển (chỉ ở khung chính của trang) =================
  function initFab() {
    if (window !== window.top || document.getElementById("fal-host")) return;
    const SIZE = 52, M = 16, PW = 400;
    const host = document.createElement("div");
    host.id = "fal-host";
    host.style.cssText = "all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;";
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `
      <style>
        .fab{position:fixed;width:${SIZE}px;height:${SIZE}px;border-radius:50%;border:0;cursor:grab;pointer-events:auto;
          background:linear-gradient(135deg,#2d88ff,#0a58d6);color:#fff;font:700 22px system-ui;display:flex;align-items:center;justify-content:center;
          box-shadow:0 6px 18px rgba(24,119,242,.45),0 2px 6px rgba(0,0,0,.25);transition:left .28s cubic-bezier(.2,.9,.3,1.2),top .28s cubic-bezier(.2,.9,.3,1.2),transform .15s,box-shadow .15s;user-select:none;touch-action:none}
        .fab:hover{transform:scale(1.08)} .fab.drag{cursor:grabbing;transition:none;transform:scale(1.12);box-shadow:0 10px 26px rgba(24,119,242,.55)}
        .fab.run::after{content:"";position:absolute;inset:-4px;border-radius:50%;border:3px solid rgba(255,255,255,.0);border-top-color:#7fe3a4;animation:sp 1s linear infinite}
        @keyframes sp{to{transform:rotate(360deg)}}
        .panel{position:fixed;width:${PW}px;border-radius:16px;overflow:hidden;background:#f0f2f5;pointer-events:none;opacity:0;transform:scale(.8);
          transition:opacity .2s ease,transform .25s cubic-bezier(.2,.9,.3,1.15);box-shadow:0 16px 48px rgba(0,0,0,.35),0 0 0 1px rgba(0,0,0,.08)}
        .panel.open{opacity:1;transform:scale(1);pointer-events:auto}
        iframe{width:100%;height:100%;border:0;display:block;background:#f0f2f5}
      </style>
      <div class="panel"></div>
      <button class="fab" title="FB Auto Like">👍</button>`;
    const fab = root.querySelector(".fab"), panel = root.querySelector(".panel");
    document.documentElement.appendChild(host);

    // Vị trí: dính vào 1 mép (l/r/t/b), trượt tự do dọc theo mép đó (t = tỉ lệ 0..1)
    let pos = { edge: "r", t: 1 };
    try { const p = JSON.parse(localStorage.getItem("fal_pos")); if (p && "lrtb".includes(p.edge)) pos = p; } catch {}
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    const xy = () => {
      const maxX = innerWidth - SIZE, maxY = innerHeight - SIZE;
      if (pos.edge === "l") return { x: 0, y: clamp(pos.t * maxY, M, maxY - M) };
      if (pos.edge === "r") return { x: maxX, y: clamp(pos.t * maxY, M, maxY - M) };
      if (pos.edge === "t") return { x: clamp(pos.t * maxX, M, maxX - M), y: 0 };
      return { x: clamp(pos.t * maxX, M, maxX - M), y: maxY };
    };
    const place = () => { const p = xy(); fab.style.left = p.x + "px"; fab.style.top = p.y + "px"; };
    function layoutPanel() {
      const p = xy(), h = Math.min(640, innerHeight - 2 * M);
      let x, y;
      if (pos.edge === "l" || pos.edge === "r") {
        x = pos.edge === "r" ? p.x - PW - 10 : p.x + SIZE + 10;
        y = clamp(p.y + SIZE / 2 - h / 2, M, innerHeight - h - M);
      } else {
        x = clamp(p.x + SIZE / 2 - PW / 2, M, innerWidth - PW - M);
        y = pos.edge === "b" ? p.y - h - 10 : p.y + SIZE + 10;
        y = clamp(y, M, innerHeight - h - M);
      }
      x = clamp(x, M, innerWidth - PW - M);
      panel.style.height = h + "px";
      panel.style.left = x + "px"; panel.style.top = y + "px";
      panel.style.transformOrigin = `${p.x + SIZE / 2 - x}px ${p.y + SIZE / 2 - y}px`;
    }
    let open = localStorage.getItem("fal_open") === "1";
    function setOpen(v) {
      open = v; localStorage.setItem("fal_open", v ? "1" : "0");
      if (v) {
        layoutPanel();
        if (!panel.firstChild) { const f = document.createElement("iframe"); f.src = chrome.runtime.getURL("popup.html"); panel.appendChild(f); }
      }
      panel.classList.toggle("open", v);
    }
    place(); layoutPanel();
    if (open) requestAnimationFrame(() => setOpen(true));
    addEventListener("resize", () => { place(); layoutPanel(); });

    // kéo thả tự do; thả ra thì hít vào MÉP gần nhất (giữ nguyên vị trí dọc theo mép); bấm (không kéo) thì mở/đóng bảng
    let sx, sy, ox, oy, moved = false, down = false;
    fab.addEventListener("pointerdown", e => {
      down = true; moved = false; sx = e.clientX; sy = e.clientY;
      const r = fab.getBoundingClientRect(); ox = r.left; oy = r.top;
      fab.setPointerCapture(e.pointerId);
    });
    fab.addEventListener("pointermove", e => {
      if (!down) return;
      const dx = e.clientX - sx, dy = e.clientY - sy;
      if (!moved && Math.hypot(dx, dy) < 5) return;
      if (!moved) { moved = true; fab.classList.add("drag"); panel.classList.remove("open"); }
      fab.style.left = clamp(ox + dx, 0, innerWidth - SIZE) + "px";
      fab.style.top = clamp(oy + dy, 0, innerHeight - SIZE) + "px";
    });
    fab.addEventListener("pointerup", () => {
      if (!down) return; down = false;
      fab.classList.remove("drag");
      if (moved) {
        const r = fab.getBoundingClientRect();
        const d = { l: r.left, r: innerWidth - r.right, t: r.top, b: innerHeight - r.bottom };
        const edge = Object.keys(d).reduce((a, k) => (d[k] < d[a] ? k : a), "l");
        const maxX = innerWidth - SIZE, maxY = innerHeight - SIZE;
        pos = { edge, t: (edge === "l" || edge === "r") ? r.top / maxY : r.left / maxX };
        localStorage.setItem("fal_pos", JSON.stringify(pos));
        place(); layoutPanel();
        if (open) setTimeout(() => panel.classList.add("open"), 150);
      } else setOpen(!open);
    });
    // vòng xoay quanh nút khi đang chạy
    const sync = async () => { try { const { job } = await chrome.storage.local.get("job"); fab.classList.toggle("run", !!(job && job.running)); } catch {} };
    sync(); chrome.storage.onChanged.addListener(sync);
  }
  initFab();

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.type === "whoami") {
      whoami().then(sendResponse, () => sendResponse({ account: "", login: false }));
      return true;
    }
    if (msg.type !== "likeLink") return;
    handle(msg).then(sendResponse, e => sendResponse({ status: "error", detail: String((e && e.message) || e) }));
    return true;
  });
})();
