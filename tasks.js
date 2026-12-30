// Assignments: typed in or imported from Google Classroom (read only). Kept in this browser.
const loadTasks = () => { const t = store.get("tasks", []); return Array.isArray(t) ? t : []; };
const saveTasks = t => store.set("tasks", t);
const API = "https://classroom.googleapis.com/v1/";

function renderTasks() {
  const tasks = loadTasks().filter(t => !t.done);
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  // Only free time that is still ahead today.
  const gaps = findGaps(classes.filter(c => c.day === todayName()))
    .map(g => ({ from: Math.max(g.from, nowMin), to: g.to })).filter(g => g.to > g.from);
  const plan = planGaps(gaps, tasks).filter(g => g.picks.length);
  $("plan").replaceChildren(...(plan.length
    ? plan.map(g => el("p", "notice", `${clock(g.from)} – ${clock(g.to)}: ${g.picks.map(t => t.title).join(", then ")}`))
    : [el("p", "muted", !tasks.length ? "Add assignments to get suggestions." : "No suitable free gap left today.")]));
  $("taskList").replaceChildren(...tasks.sort((a, b) => (a.due ?? Infinity) - (b.due ?? Infinity)).map(t => {
    const row = el("div", "task");
    const due = !t.due ? "No due date" : (t.due < Date.now() ? "Overdue: " : "Due ") +
      new Date(t.due).toLocaleDateString("en", { day: "numeric", month: "short" });
    const info = el("div");
    info.append(el("strong", "", t.title), el("small", "", `${due} · ${t.minutes} min${t.course ? " · " + t.course : ""}`));
    row.append(info, button("btn ghost", "Done", () => {
      saveTasks(loadTasks().map(x => x.id === t.id ? { ...x, done: true } : x));
      renderTasks();
    }));
    return row;
  }));
}

$("taskForm").addEventListener("submit", e => {
  e.preventDefault();
  const form = e.target;
  const title = form.title.value.trim();
  if (!title) return;
  const due = form.due.value ? new Date(form.due.value + "T23:59").getTime() : null;
  saveTasks([...loadTasks(), { id: "m" + Date.now(), title, due, minutes: Number(form.minutes.value) }]);
  form.reset();
  renderTasks();
});

// Reads every page of a Classroom list.
async function getAll(path, field, token) {
  let items = [], page = "";
  do {
    const url = API + path + (path.includes("?") ? "&" : "?") + "pageToken=" + encodeURIComponent(page);
    const res = await fetch(url, { headers: { Authorization: "Bearer " + token } });
    if (!res.ok) throw new Error((await res.json().catch(() => null))?.error?.message || "Error " + res.status);
    const data = await res.json();
    items = items.concat(data[field] || []);
    page = data.nextPageToken || "";
  } while (page);
  return items;
}

async function importClassroom(token) {
  const state = text => $("classroomState").textContent = text;
  state("Reading your courses...");
  try {
    const courses = await getAll("courses?studentId=me&courseStates=ACTIVE", "courses", token);
    const found = [];
    for (const course of courses) {
      const base = `courses/${encodeURIComponent(course.id)}/courseWork`;
      const [work, subs] = await Promise.all([
        getAll(base, "courseWork", token),
        getAll(base + "/-/studentSubmissions?userId=me", "studentSubmissions", token)
      ]);
      const handedIn = new Set(subs.filter(s => ["TURNED_IN", "RETURNED"].includes(s.state)).map(s => s.courseWorkId));
      for (const w of work) {
        const due = classroomDue(w);
        // Skip finished work and anything more than a week overdue.
        if (handedIn.has(w.id) || (due && due < Date.now() - 7 * 86400000)) continue;
        found.push({ id: "g" + w.id, title: w.title, course: course.name, due, minutes: 30 });
      }
    }
    // Replace earlier imports, keep typed tasks and remember which were marked done.
    const old = loadTasks();
    const done = new Set(old.filter(t => t.done).map(t => t.id));
    saveTasks([...old.filter(t => !t.id.startsWith("g")), ...found.map(t => ({ ...t, done: done.has(t.id) }))]);
    state(`Imported ${found.length} pending assignments.`);
    renderTasks();
  } catch (e) {
    state("Classroom import failed: " + e.message);
  }
}

$("classroomBtn").addEventListener("click", () => {
  const state = text => $("classroomState").textContent = text;
  if (!GOOGLE_CLIENT_ID) return state("Google Classroom is not set up yet. You can add assignments below.");
  if (!window.google?.accounts) return state("Google sign-in has not loaded. Check your internet and try again.");
  google.accounts.oauth2.initTokenClient({
    client_id: GOOGLE_CLIENT_ID,
    scope: "https://www.googleapis.com/auth/classroom.courses.readonly https://www.googleapis.com/auth/classroom.coursework.me.readonly",
    callback: r => r.access_token ? importClassroom(r.access_token) : state("Sign-in was not completed."),
    error_callback: () => state("Sign-in was closed or blocked.")
  }).requestAccessToken();
});
renderTasks();
