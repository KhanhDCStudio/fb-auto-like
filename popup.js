const $ = id => document.getElementById(id);

const DEFAULTS = {
  links: "",
  doLike: true, doComment: false, commentPct: 100, useCache: true, restore: true,
  minDelay: 20, maxDelay: 45,
  ollamaUrl: "http://localhost:11434", model: "qwen3.5:9b", prompt: ""
};
const FIELDS = Object.keys(DEFAULTS);

async function load() {
  const s = { ...DEFAULTS, ...(await chrome.storage.local.get(FIELDS)) };
  if (!s.prompt) s.prompt = (await chrome.runtime.sendMessage({ type: "defaultPrompt" })).prompt;
  for (const k of FIELDS) {
    const el = $(k);
    if (el.type === "checkbox") el.checked = !!s[k];
    else el.value = s[k];
  }
  updateCount();
}

async function save() {
  const out = {};
  for (const k of FIELDS) {
    const el = $(k);
    out[k] = el.type === "checkbox" ? el.checked
      : el.type === "number" ? (el.value === "" ? DEFAULTS[k] : Number(el.value))   // để trống → mặc định, 0 giữ nguyên là 0
      : el.value;
  }
  if (out.maxDelay < out.minDelay) out.maxDelay = out.minDelay;
  await chrome.storage.local.set(out);
}
FIELDS.forEach(k => $(k).addEventListener("change", save));

async function updateCount() {
  const r = await chrome.runtime.sendMessage({ type: "countLinks", text: $("links").value });
  $("count").textContent = `${r.count}/200` + (r.bad ? ` · ${r.bad} dòng sai` : "") + (r.cut ? ` · cắt ${r.cut}` : "");
}
$("links").addEventListener("input", () => { updateCount(); });
$("links").addEventListener("change", save);

// Tự nhận diện tab Facebook: ưu tiên tab đang xem ở cửa sổ hiện tại, không có thì tab Facebook khác đang mở
let fbTabId = null;
async function detectTab() {
  const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
  const r = await chrome.runtime.sendMessage({ type: "findTab", tabId: active && active.id });
  const box = $("tabInfo");
  if (r && r.ok) {
    fbTabId = r.id;
    box.textContent = "🟦 Sẽ chạy trên tab: " + (r.title || r.url).slice(0, 60);
    box.style.background = "#e7f3ff";
  } else {
    fbTabId = null;
    box.textContent = "⚠️ Không thấy tab Facebook nào đang mở — hãy mở facebook.com (đã đăng nhập) rồi mở lại popup.";
    box.style.background = "#fff4e5";
  }
}

$("start").onclick = async () => {
  await save();
  const job = (await chrome.storage.local.get("job")).job;
  if (job && job.running) { $("status").textContent = "⚠️ Đang chạy rồi. Bấm Dừng nếu muốn chạy lại."; return; }
  await detectTab();
  const r = await chrome.runtime.sendMessage({
    type: "startLinks",
    tabId: fbTabId,
    restore: $("restore").checked,
    text: $("links").value,
    doLike: $("doLike").checked,
    doComment: $("doComment").checked,
    commentPct: $("commentPct").value,
    useCache: $("useCache").checked,
    minDelay: $("minDelay").value,           // gửi nguyên chuỗi: để trống = dùng mặc định, 0 = không nghỉ
    maxDelay: $("maxDelay").value
  });
  $("status").textContent = r.ok ? `Đang chạy ${r.count} link…` : "⚠️ " + r.error;
};

$("stop").onclick = async () => {
  await chrome.runtime.sendMessage({ type: "stopLinks" });
  $("status").textContent = "Đã yêu cầu dừng (xong thao tác đang dở rồi dừng)";
};

$("loadModels").onclick = async () => {
  await save();
  const r = await chrome.runtime.sendMessage({ type: "models" });
  if (!r.ok) { $("status").textContent = "⚠️ " + r.error; return; }
  $("modelList").innerHTML = r.models.map(m => `<option value="${m}">`).join("");
  $("status").textContent = `Ollama OK — ${r.models.length} model: ${r.models.join(", ")}`;
};
$("resetPrompt").onclick = async () => {
  $("prompt").value = (await chrome.runtime.sendMessage({ type: "defaultPrompt" })).prompt;
  save();
};
$("clearLog").onclick = () => chrome.storage.local.set({ logs: [] });

$("clearCache").onclick = async () => {
  const { likedCache = {} } = await chrome.storage.local.get("likedCache");
  const n = Object.keys(likedCache).length;
  if (!n) { $("status").textContent = "Cache đang trống"; return; }
  if (!confirm(`Xóa cache ${n} link đã like?\nLần chạy sau extension sẽ mở lại các link này (bài đã like sẵn vẫn không bị like lại).`)) return;
  await chrome.runtime.sendMessage({ type: "clearCache" });
  $("status").textContent = `Đã xóa cache (${n} link)`;
};

async function refresh() {
  const { logs = [], job, likedCache = {} } = await chrome.storage.local.get(["logs", "job", "likedCache"]);
  $("cacheInfo").textContent = `Cache: ${Object.keys(likedCache).length} link`;
  const box = $("log");
  const atBottom = box.scrollTop + box.clientHeight >= box.scrollHeight - 5;
  box.textContent = logs.join("\n");
  if (atBottom) box.scrollTop = box.scrollHeight;
  const cur = $("status").textContent;
  if (job && job.running) {
    $("status").textContent = `Đang chạy: link ${Math.min(job.idx + 1, job.queue.length)}/${job.queue.length}`;
  } else if (job && !cur.startsWith("⚠️") && !cur.startsWith("Ollama") && !cur.startsWith("Đã yêu cầu")) {
    const c = job.results.reduce((a, r) => (a[r.status] = (a[r.status] || 0) + 1, a), {});
    $("status").textContent = job.results.length
      ? `Dừng — đã xử lý ${job.results.length}/${job.queue.length} (like mới ${c.liked || 0}, đã like sẵn ${c.already || 0})`
      : "Sẵn sàng";
  }
}
chrome.storage.onChanged.addListener(refresh);

load().then(refresh).then(detectTab);
