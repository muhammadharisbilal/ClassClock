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

const $$ = q => [...document.querySelectorAll(q)];
const status = (text, bad) => { $("status").textContent = text; $("status").className = bad ? "error" : ""; };

// ---------- Settings ----------
for (const id of ["apiKey", "model", "section"]) {
  const input = $(id);
  input.value = store.get(id, input.value);
  input.addEventListener("change", () => { store.set(id, input.value.trim()); showKeyState(); });
}
function showKeyState() {
  $("keyState").textContent = $("apiKey").value.trim() ? "(saved)" : "(needed for AI)";
}
showKeyState();
$("keyBox").open = !$("apiKey").value;
$("keyBox").hidden = Boolean(PROXY_URL);

function openScan() { status(""); $("scan").showModal(); }
for (const id of ["fab", "uploadBtn"]) $(id).addEventListener("click", openScan);
$("infoBtn").addEventListener("click", () => $("about").showModal());
for (const b of $$("[data-close]")) b.addEventListener("click", () => b.closest("dialog").close());

// ---------- Image ----------
// Shrinks large photos so the upload is quick but the text stays readable.
async function prepareImage(file) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1800 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.85);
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
  const url = PROXY_URL ? `${PROXY_URL}?model=${encodeURIComponent(model)}`
    : `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const call = body => fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(PROXY_URL ? {} : { "x-goog-api-key": key }) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(45000)
  });

  let res = await call({ contents, generationConfig: { responseFormat: { text: { mimeType: "application/json", schema } } } });
  // If the structured-output settings are rejected, the prompt alone still asks for JSON.
  if (res.status === 400) res = await call({ contents });
  if (!res.ok) {
    const detail = (await res.json().catch(() => null))?.error?.message || "";
    const hint = res.status === 429 ? "Free limit reached. Please try again later."
      : res.status === 503 ? "The AI is busy. Please try again in a minute."
      : PROXY_URL ? "The server could not read the timetable." : "Check your API key.";
    throw new Error(`${hint} (${res.status}) ${detail}`);
  }
  const data = await res.json();
  const text = (data.candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || "").join("");
  try { return parseReply(text); }
  catch { throw new Error("The AI reply could not be understood. Try again with a clearer picture."); }
}

$("readBtn").addEventListener("click", async () => {
  const key = $("apiKey").value.trim();
  if (!key && !PROXY_URL) { $("keyBox").open = true; $("apiKey").focus(); return status("Add your Gemini API key first.", true); }
  if (!imageData) return status("Choose a timetable picture first.", true);
  $("readBtn").disabled = true;
  let label = "Reading your timetable", seconds = 0;
  status(label + "...");
  const counter = setInterval(() => status(`${label}... ${++seconds}s`), 1000);
  try {
    const ask = model => askGemini(imageData, key, model, $("section").value.trim());
    const first = PROXY_URL ? "gemini-3.5-flash-lite" : $("model").value;
    // Alternate between the two models, pausing between rounds, while the service is busy.
    const second = first === "gemini-3.8-flash" ? "gemini-3.5-flash-lite" : "gemini-3.8-flash";
    const plan = [[first, 0], [second, 0], [first, 5], [second, 10]];
    let found;
    for (const [i, [model, pause]] of plan.entries()) {
      await new Promise(done => setTimeout(done, pause * 1000));
      try {
        found = await ask(model);
        break;
      } catch (err) {
        const busy = err.name === "TimeoutError" || /\((429|500|503)\)/.test(err.message);
        if (!busy || i === plan.length - 1) throw err;
        label = "The AI is busy. Trying again";
      }
    }
    if (!found.length) return status("No classes found. Try a clearer picture or check the section name.", true);
    status(`Found ${found.length} classes. Check them below.`);
    $("scan").close();
    openReview(found, true);
  } catch (e) {
    status(e.name === "TimeoutError" ? "The AI took too long. Try again." :
      e instanceof TypeError ? "Could not reach the AI. Check your internet connection." : e.message, true);
  } finally {
    clearInterval(counter);
    $("readBtn").disabled = false;
  }
});

// ---------- Helpers ----------
function el(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className || "";
  if (text !== undefined) node.textContent = text;
  return node;
}
function button(className, text, onClick) {
  const b = el("button", className, text);
  b.type = "button";
  b.addEventListener("click", onClick);
  return b;
}
const todayName = () => DAYS[(new Date().getDay() + 6) % 7];
const time12 = t => { const m = toMinutes(t); return `${Math.floor(m / 60) % 12 || 12}:${String(m % 60).padStart(2, "0")} ${m < 720 ? "AM" : "PM"}`; };
const range = c => c.end ? `${time12(c.start)} – ${time12(c.end)}` : time12(c.start);
const duration = min => min < 60 ? `${min}m` : `${Math.floor(min / 60)}h ${min % 60}m`;
const clock = min => time12(`${Math.floor(min / 60)}:${String(min % 60).padStart(2, "0")}`);
const COLORS = ["#7c3aed", "#0f766e", "#2563eb", "#db2777", "#d97706", "#059669", "#dc2626", "#0891b2"];
const colorOf = name => COLORS[[...name].reduce((n, ch) => n + ch.charCodeAt(0), 0) % COLORS.length];

// ---------- Review ----------
let reviewingUpload = false;

function addRow(c = {}) {
  const card = el("div", "row-card");
  for (const [field, label, type] of [["subject", "Subject", "text"], ["day", "Day", "select"], ["room", "Room", "text"], ["start", "Start", "time"], ["end", "End", "time"]]) {
    const input = document.createElement(type === "select" ? "select" : "input");
    if (type === "select") for (const d of ["", ...DAYS]) input.add(new Option(d || "Choose", d));
    else input.type = type;
    input.name = field;
    input.value = c[field] || "";
    input.addEventListener("input", showChanges);
    const wrap = el("label", "", label);
    wrap.append(input);
    card.append(wrap);
  }
  card.append(button("btn danger", "Delete class", () => { card.remove(); showChanges(); }));
  $("rows").append(card);
  return card;
}

const readRows = () => [...$("rows").children].map(card =>
  cleanClass(Object.fromEntries([...card.querySelectorAll("input,select")].map(i => [i.name, i.value]))));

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

function openReview(list, fromUpload, focus) {
  reviewingUpload = fromUpload;
  $("rows").replaceChildren();
  list.forEach(c => addRow(c));
  if (!list.length) addRow();
  $("reviewError").textContent = "";
  $("review").showModal();
  showChanges();
  if (focus !== undefined) $("rows").children[focus]?.querySelector("input").focus();
}

$("manualBtn").addEventListener("click", () => { $("scan").close(); openReview(classes, false); });
$("addBtn").addEventListener("click", () => { addRow().querySelector("input").focus(); showChanges(); });
$("addClassBtn").addEventListener("click", () => {
  openReview(classes, false);
  if (classes.length) addRow().querySelector("input").focus();
});
$("sampleBtn").addEventListener("click", () => {
  $("scan").close();
  openReview([
    { subject: "ICT Theory", day: "Monday", start: "08:30", end: "10:10", room: "Ac 204" },
    { subject: "Calculus", day: "Monday", start: "11:00", end: "12:00", room: "Ac 101" },
    { subject: "Programming Lab", day: "Tuesday", start: "11:00", end: "13:00", room: "Lab 2" },
    { subject: "English", day: "Wednesday", start: "10:00", end: "11:00", room: "Ac 105" },
    { subject: "Islamic Studies", day: "Friday", start: "08:30", end: "10:10", room: "" }
  ], true);
});

$("saveBtn").addEventListener("click", () => {
  const list = readRows();
  let ok = list.length > 0;
  [...$("rows").children].forEach((card, i) => {
    card.classList.toggle("invalid", !isValid(list[i]));
    ok = ok && isValid(list[i]);
  });
  if (!ok) {
    $("reviewError").textContent = "Each class needs a subject, day and start time, and must end after it starts.";
    return;
  }
  classes = sortClasses(list);
  sent.clear();
  $("review").close();
  const kept = store.set("classes", classes);
  tick();
  if (!kept) alert("This browser blocked saving. The schedule will be lost when you close the page.");
});

$("clearBtn").addEventListener("click", () => {
  if (!confirm("Remove all classes?")) return;
  classes = [];
  store.set("classes", classes);
  render();
});

// ---------- Screens ----------
let tab = "today", view = "day", chosenDay = todayName(), drawn = "";
const upcoming = now => classes.map(c => ({ c, at: nextStart(c, now) })).sort((a, b) => a.at - b.at);

function classCard(c, next) {
  const card = el("div", c === next ? "class is-next" : "class");
  card.style.borderLeftColor = colorOf(c.subject);
  const info = el("div");
  info.append(el("strong", "", c.subject), el("span", "", range(c)));
  if (c.room) info.append(el("span", "", "Room: " + c.room));
  const edit = button("icon-btn", "✎", () => openReview(classes, false, classes.indexOf(c)));
  edit.setAttribute("aria-label", "Edit " + c.subject);
  card.append(info, edit);
  return card;
}

const listOf = (items, next, emptyText) => items.length ? items.map(c => classCard(c, next)) : [el("p", "empty", emptyText)];

// The countdown updates often, so it is drawn separately from the lists.
function renderHero() {
  const hero = $("hero");
  if (!classes.length) {
    hero.replaceChildren(el("span", "pill", "Welcome"), el("div", "subject", "No classes yet"),
      el("p", "", "Scan your timetable picture to start."), button("btn", "Scan timetable", openScan));
    return;
  }
  const now = new Date();
  const { c, at } = upcoming(now)[0];
  const min = Math.ceil((at - now) / 60000);
  const top = el("div", "hero-top");
  top.append(el("span", "pill", "Next class • " + c.day));
  if (c.room) top.append(el("span", "pill room-pill", "📍 " + c.room));
  const count = el("div", "count");
  count.append(el("b", "", [[Math.floor(min / 1440), "d"], [Math.floor(min % 1440 / 60), "h"], [min % 60, "m"]]
    .filter(([n, unit]) => n || unit === "m").map(([n, unit]) => n + unit).join(" ")));
  hero.replaceChildren(top, el("div", "subject", c.subject), el("div", "", "Starts in"), count, el("div", "", range(c)));
}

function render() {
  const now = new Date(), today = todayName();
  const next = classes.length ? upcoming(now)[0].c : null;
  const todays = classes.filter(c => c.day === today);
  renderHero();

  const nowMin = now.getHours() * 60 + now.getMinutes();
  $("stats").replaceChildren(...[
    [classes.length, "classes a week"],
    [todays.filter(c => toMinutes(c.start) > nowMin).length, "left today"],
    [new Set(classes.map(c => c.subject)).size, "subjects"]
  ].map(([n, label]) => { const box = el("div"); box.append(el("strong", "", n), el("span", "", label)); return box; }));

  const gaps = findGaps(todays);
  const gapText = !todays.length ? "No classes today. Enjoy your day." :
    todays.length === 1 ? "Only 1 class today, so no gaps between classes." :
    !gaps.length ? "No free time between today's classes." :
    gaps.map(g => `${clock(g.from)} – ${clock(g.to)} (${duration(g.to - g.from)} free)`).join("\n");
  $("gap").replaceChildren(el("h2", "", `☕ Free-Gap Finder (${today})`), el("div", "muted", gapText));
  $("gap").style.whiteSpace = "pre-line";

  $("todayTitle").textContent = `${today}'s Schedule`;
  $("todayCount").textContent = `${todays.length} ${todays.length === 1 ? "class" : "classes"}`;
  $("todayList").replaceChildren(...listOf(todays, next, "Nothing scheduled today."));

  for (const b of $$("[data-view]")) b.setAttribute("aria-pressed", b.dataset.view === view);
  $("dayChips").hidden = view !== "day";
  $("dayChips").replaceChildren(...DAYS.map(day => {
    const b = button("", `${day.slice(0, 3)} (${classes.filter(c => c.day === day).length})`, () => { chosenDay = day; render(); });
    b.setAttribute("aria-pressed", day === chosenDay);
    return b;
  }));
  if (view === "day") $("week").replaceChildren(...listOf(classes.filter(c => c.day === chosenDay), next, "No classes on " + chosenDay + "."));
  else $("week").replaceChildren(...(classes.length ? DAYS.filter(d => classes.some(c => c.day === d)).flatMap(day =>
    [el("h2", "", day), ...listOf(classes.filter(c => c.day === day), next, "")]) : [el("p", "empty", "No classes yet.")]));

  const clashes = findClashes(classes);
  $("clashes").hidden = !clashes.length;
  $("clashes").textContent = ["Time clashes:", ...clashes].join("\n");

  $("clearBtn").textContent = `Remove All Classes (${classes.length})`;
  $("clearBtn").disabled = $("icsBtn").disabled = !classes.length;
  showNotifyState();
  renderScreen();
  if (window.renderTasks) renderTasks();
  if (window.renderAttendance) renderAttendance();
  drawn = today + (next ? describe(next) : "") + nowMin;
}

let screenDay = DAYS.indexOf(todayName());
function renderScreen() {
  const day = DAYS[screenDay];
  $("screenDay").textContent = day;
  const items = classes.filter(c => c.day === day);
  $("screenList").replaceChildren(...listOf(items, null, classes.length ? "No classes on " + day + "." : "Scan your timetable to fill this screen."));
}
for (const [id, step] of [["prevDay", -1], ["nextDay", 1]])
  $(id).addEventListener("click", () => { screenDay = (screenDay + step + 7) % 7; renderScreen(); });

function showTab(name) {
  tab = name;
  document.body.dataset.tab = name;
  for (const s of $$(".tab")) s.hidden = s.id !== "tab-" + name;
  for (const b of $$("[data-tab]")) b.setAttribute("aria-current", b.dataset.tab === name ? "page" : "false");
  $("title").textContent = { today: "ClassClock", timetable: "Timetable", manage: "Manage" }[name];
  render();
  window.scrollTo(0, 0);
}
for (const b of $$("[data-tab]")) b.addEventListener("click", () => showTab(b.dataset.tab));
for (const b of $$("[data-view]")) b.addEventListener("click", () => { view = b.dataset.view; render(); });

$("seeBtn").addEventListener("click", () => showTab("timetable"));

// ---------- Themes ----------
function setTheme(name) {
  document.documentElement.dataset.theme = name;
  store.set("theme2", name);
  for (const b of $("themes").children) b.setAttribute("aria-pressed", b.dataset.theme === name);
}
for (const name of ["indigo", "solarized", "nord", "gruvbox", "latte"]) {
  const b = button("", name[0].toUpperCase() + name.slice(1), () => setTheme(name));
  b.dataset.theme = name;
  $("themes").append(b);
}
setTheme(["indigo", "solarized", "nord", "gruvbox", "latte"].includes(document.documentElement.dataset.theme) ? document.documentElement.dataset.theme : "indigo");

// ---------- Reminders ----------
let worker = null;
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").then(() => navigator.serviceWorker.ready).then(r => worker = r).catch(() => {});

let lead = Number(store.get("lead", 10)) || 10;
const canNotify = () => "Notification" in window && Notification.permission === "granted";
const remindersOn = () => canNotify() && store.get("reminders", false);

function showNotifyState(problem) {
  const on = Boolean(remindersOn());
  $("notifyBtn").setAttribute("aria-checked", on);
  let text = problem;
  if (!text && !on) text = "Reminders are off. For alerts when this page is closed, add your classes to your calendar.";
  if (!text && !classes.length) text = "Reminders are on. Add classes to schedule them.";
  if (!text) {
    // First reminder time that is still ahead of us.
    const now = new Date();
    const nextAlert = upcoming(new Date(now.getTime() + lead * 60000))[0];
    const at = new Date(nextAlert.at - lead * 60000);
    text = `${classes.length} weekly reminders on. Next alert: ${at.toLocaleDateString("en", { weekday: "short" })} ${time12(at.getHours() + ":" + String(at.getMinutes()).padStart(2, "0"))} (${nextAlert.c.subject})`;
  }
  $("notifyState").textContent = text;
  $("leadChips").replaceChildren(...[5, 10, 15, 30, 45].map(n => {
    const b = button("", n + "m", () => { lead = n; store.set("lead", n); showNotifyState(); });
    b.setAttribute("aria-pressed", n === lead);
    return b;
  }));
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
  if (remindersOn()) { store.set("reminders", false); return showNotifyState(); }
  if (await Notification.requestPermission() !== "granted")
    return showNotifyState("Notifications are blocked. Allow them in your browser's site settings.");
  store.set("reminders", true);
  showNotifyState();
  if (!await notify("ClassClock", "Reminders are on.")) showNotifyState("This browser could not show a notification. Use the calendar file.");
});

function checkReminders() {
  if (!remindersOn()) return;
  const now = new Date();
  for (const { c, at } of upcoming(now)) {
    const id = describe(c) + at.getTime();
    if (at - now <= lead * 60000 && !sent.has(id)) {
      sent.add(id);
      notify(`${c.subject} at ${time12(c.start)}`, c.room || "Class starts soon");
    }
  }
}

$("icsBtn").addEventListener("click", () => {
  const blob = new Blob([buildIcs(classes, lead, new Date())], { type: "text/calendar" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "classclock.ics";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

// Redraw only when the minute changes, so animations do not restart needlessly.
function tick() {
  render();
  checkReminders();
}
function onTimer() {
  const now = new Date();
  const key = todayName() + (classes.length ? describe(upcoming(now)[0].c) : "") + (now.getHours() * 60 + now.getMinutes());
  if (key !== drawn) render();
  checkReminders();
}
showTab(tab);
checkReminders();
setInterval(onTimer, 5000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) tick(); });
