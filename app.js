const $ = id => document.getElementById(id);

// Storage can be blocked (private mode), so every access is guarded.
const store = {
  get(k, fallback) { try { return JSON.parse(localStorage.getItem("cc_" + k)) ?? fallback; } catch { return fallback; } },
  set(k, v) { try { localStorage.setItem("cc_" + k, JSON.stringify(v)); return true; } catch { return false; } }
};

const saved = store.get("classes", []);
let classes = Array.isArray(saved) ? sortClasses(saved.map(cleanClass).filter(isValid)) : [];
let imageData = null;
const sent = new Set();

const status = (text, bad) => { $("status").textContent = text; $("status").className = bad ? "error" : ""; };

// ---------- Settings ----------
for (const id of ["apiKey", "model", "section", "lead"]) {
  const el = $(id);
  el.value = store.get(id, el.value);
  el.addEventListener("change", () => { store.set(id, el.value.trim()); showKeyState(); });
}
function showKeyState() {
  $("keyState").textContent = $("apiKey").value.trim() ? "(saved)" : "(needed for AI)";
}
showKeyState();
$("keyBox").open = !$("apiKey").value;

// ---------- Image ----------
// Shrinks large photos so the upload is quick but the text stays readable.
async function prepareImage(file) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.9);
}

$("image").addEventListener("change", async () => {
  imageData = null;
  $("preview").hidden = true;
  const file = $("image").files[0];
  if (!file) return;
  try {
    imageData = await prepareImage(file);
    $("preview").src = imageData;
    $("preview").hidden = false;
    status("");
  } catch {
    status("This file could not be opened. Use a JPG, PNG or WebP picture.", true);
  }
});

// ---------- AI ----------
async function askGemini(image, key, model, section) {
  const prompt = `Read this university class timetable image and list every weekly class.
${section ? `Only include classes for this section or batch: ${JSON.stringify(section)}.` : ""}
Rules: day is the full English day name. start and end are 24-hour HH:MM. If the table has times
without am/pm, assume classes run between 08:00 and 20:00. One entry per class per day; merge
back-to-back slots of the same class. Use "" for anything you cannot read. Do not invent classes.
Reply with JSON only: {"classes":[{"subject":"","day":"","start":"","end":"","room":""}]}`;

  const fields = ["subject", "day", "start", "end", "room"];
  const schema = {
    type: "object", required: ["classes"],
    properties: { classes: { type: "array", items: { type: "object", required: fields,
      properties: Object.fromEntries(fields.map(f => [f, { type: "string" }])) } } }
  };
  const contents = [{ parts: [
    { inline_data: { mime_type: "image/jpeg", data: image.split(",")[1] } },
    { text: prompt }
  ] }];
  const call = body => fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(90000)
  });

  let res = await call({ contents, generationConfig: { responseFormat: { text: { mimeType: "application/json", schema } } } });
  // If the structured-output settings are rejected, the prompt alone still asks for JSON.
  if (res.status === 400) res = await call({ contents });
  if (!res.ok) {
    const detail = (await res.json().catch(() => null))?.error?.message || "";
    const hint = res.status === 429 ? "Free limit reached. Wait a while or switch to the backup model."
      : res.status === 503 ? "The AI is busy. Try again or switch to the backup model."
      : "Check your API key.";
    throw new Error(`${hint} (${res.status}) ${detail}`);
  }
  const data = await res.json();
  const text = (data.candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || "").join("");
  try { return parseReply(text); }
  catch { throw new Error("The AI reply could not be understood. Try again with a clearer picture."); }
}

$("readBtn").addEventListener("click", async () => {
  const key = $("apiKey").value.trim();
  if (!key) { $("keyBox").open = true; $("apiKey").focus(); return status("Add your Gemini API key first.", true); }
  if (!imageData) return status("Choose a timetable picture first.", true);
  $("readBtn").disabled = true;
  status("Reading your timetable. This can take up to a minute.");
  try {
    const found = await askGemini(imageData, key, $("model").value, $("section").value.trim());
    if (!found.length) return status("No classes found. Try a clearer picture or check the section name.", true);
    status(`Found ${found.length} classes. Check them below.`);
    openReview(found, true);
  } catch (e) {
    status(e.name === "TimeoutError" ? "The AI took too long. Try again." :
      e instanceof TypeError ? "Could not reach the AI. Check your internet connection." : e.message, true);
  } finally {
    $("readBtn").disabled = false;
  }
});

// ---------- Review ----------
let reviewingUpload = false;

function addRow(c = {}) {
  const tr = document.createElement("tr");
  for (const [field, type] of [["subject", "text"], ["day", "select"], ["start", "time"], ["end", "time"], ["room", "text"]]) {
    const el = document.createElement(type === "select" ? "select" : "input");
    if (type === "select") for (const d of ["", ...DAYS]) el.add(new Option(d || "Choose", d));
    else el.type = type;
    el.name = field;
    el.value = c[field] || "";
    el.setAttribute("aria-label", field);
    el.addEventListener("input", showChanges);
    tr.insertCell().append(el);
  }
  const del = document.createElement("button");
  del.type = "button"; del.className = "ghost"; del.textContent = "✕";
  del.setAttribute("aria-label", "Delete class");
  del.addEventListener("click", () => { tr.remove(); showChanges(); });
  tr.insertCell().append(del);
  $("rows").append(tr);
}

const readRows = () => [...$("rows").rows].map(tr =>
  cleanClass(Object.fromEntries([...tr.querySelectorAll("input,select")].map(el => [el.name, el.value]))));

// After a new upload, show what differs from the saved timetable.
function showChanges() {
  const box = $("changes");
  box.hidden = true;
  if (!reviewingUpload || !classes.length) return;
  const { added, removed } = compare(classes, readRows());
  box.hidden = false;
  box.textContent = added.length || removed.length
    ? ["Changes from your saved timetable:", ...added.map(x => "New: " + x), ...removed.map(x => "Gone: " + x)].join("\n")
    : "No changes from your saved timetable.";
}

function openReview(list, fromUpload) {
  reviewingUpload = fromUpload;
  $("rows").replaceChildren();
  list.forEach(addRow);
  if (!list.length) addRow();
  $("reviewError").textContent = "";
  $("review").hidden = false;
  showChanges();
  $("review").scrollIntoView({ behavior: "smooth" });
}

$("manualBtn").addEventListener("click", () => openReview(classes, false));
$("editBtn").addEventListener("click", () => openReview(classes, false));
$("addBtn").addEventListener("click", () => { addRow(); showChanges(); });
$("cancelBtn").addEventListener("click", () => { $("review").hidden = true; });
$("sampleBtn").addEventListener("click", () => openReview([
  { subject: "ICT Theory", day: "Monday", start: "09:00", end: "10:00", room: "Room 101" },
  { subject: "Programming Lab", day: "Tuesday", start: "11:00", end: "13:00", room: "Lab 2" },
  { subject: "Calculus", day: "Wednesday", start: "10:00", end: "11:00", room: "Room 204" },
  { subject: "English", day: "Friday", start: "08:30", end: "09:30", room: "Room 105" }
], true));

$("saveBtn").addEventListener("click", () => {
  const list = readRows();
  let ok = list.length > 0;
  [...$("rows").rows].forEach((tr, i) => {
    tr.classList.toggle("invalid", !isValid(list[i]));
    ok = ok && isValid(list[i]);
  });
  if (!ok) {
    $("reviewError").textContent = "Each class needs a subject, day and start time, and must end after it starts.";
    return;
  }
  classes = sortClasses(list);
  sent.clear();
  $("review").hidden = true;
  render();
  status(store.set("classes", classes) ? "Schedule saved." : "This browser blocked saving. The schedule will be lost when you close the page.");
  $("schedule").scrollIntoView({ behavior: "smooth" });
});

$("clearBtn").addEventListener("click", () => {
  if (!confirm("Delete your saved schedule?")) return;
  classes = [];
  store.set("classes", classes);
  $("review").hidden = true;
  render();
});

// ---------- Schedule ----------
const upcoming = now => classes.map(c => ({ c, at: nextStart(c, now) })).sort((a, b) => a.at - b.at);

function el(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function render() {
  $("schedule").hidden = $("next").hidden = !classes.length;
  if (!classes.length) return;
  const now = new Date();
  const { c: nextClass, at } = upcoming(now)[0];
  const mins = Math.ceil((at - now) / 60000);
  const wait = mins < 60 ? `${mins} min` : mins < 1440 ? `${Math.floor(mins / 60)} h ${mins % 60} min`
    : `${Math.floor(mins / 1440)} d ${Math.floor(mins % 1440 / 60)} h`;
  $("next").replaceChildren(el("span", "room", `Next class in ${wait}`), el("strong", "", nextClass.subject),
    el("span", "", `${nextClass.day} ${nextClass.start}${nextClass.room ? " · " + nextClass.room : ""}`));

  $("week").replaceChildren(...DAYS.filter(d => classes.some(c => c.day === d)).map(day => {
    const box = el("div", "day");
    box.append(el("h3", "", day));
    for (const c of classes.filter(x => x.day === day)) {
      const row = el("div", c === nextClass ? "class is-next" : "class");
      const info = el("div", "");
      info.append(el("div", "", c.subject), el("div", "room", c.room));
      row.append(el("span", "time", c.end ? `${c.start}–${c.end}` : c.start), info);
      box.append(row);
    }
    return box;
  }));

  const clashes = findClashes(classes);
  $("clashes").hidden = !clashes.length;
  $("clashes").textContent = ["Time clashes:", ...clashes].join("\n");
}

// ---------- Reminders ----------
let worker = null;
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").then(() => navigator.serviceWorker.ready).then(r => worker = r).catch(() => {});

const canNotify = () => "Notification" in window && Notification.permission === "granted";

function showNotifyState(text) {
  const on = canNotify() && store.get("reminders", false);
  $("notifyState").textContent = text || (on ? "Browser reminders are on." : "");
  $("notifyBtn").textContent = on ? "Turn off browser reminders" : "Turn on browser reminders";
}

async function notify(title, body) {
  try {
    if (worker) await worker.showNotification(title, { body });
    else new Notification(title, { body });
    return true;
  } catch { return false; }
}

$("notifyBtn").addEventListener("click", async () => {
  if (!("Notification" in window)) return showNotifyState("This browser does not support reminders. Use the calendar file.");
  if (canNotify() && store.get("reminders", false)) { store.set("reminders", false); return showNotifyState(); }
  if (await Notification.requestPermission() !== "granted")
    return showNotifyState("Notifications are blocked. Allow them in your browser's site settings.");
  store.set("reminders", true);
  showNotifyState();
  if (!await notify("ClassClock", "Reminders are on.")) showNotifyState("This browser could not show a notification. Use the calendar file.");
});

function checkReminders() {
  if (!canNotify() || !store.get("reminders", false)) return;
  const now = new Date(), lead = Number($("lead").value);
  for (const { c, at } of upcoming(now)) {
    const id = describe(c) + at.getTime();
    if (at - now <= lead * 60000 && !sent.has(id)) {
      sent.add(id);
      notify(`${c.subject} at ${c.start}`, c.room || "Class starts soon");
    }
  }
}

$("icsBtn").addEventListener("click", () => {
  const blob = new Blob([buildIcs(classes, Number($("lead").value), new Date())], { type: "text/calendar" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "classclock.ics";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

function tick() { render(); checkReminders(); }
tick();
showNotifyState();
setInterval(tick, 20000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) tick(); });
