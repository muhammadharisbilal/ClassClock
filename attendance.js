// Attendance record, kept in this browser. past: earlier totals; marks: one entry per class per date.
const loadAttendance = () => {
  const a = store.get("attendance", {});
  return { past: a.past || {}, marks: a.marks || {} };
};
const saveAttendance = a => store.set("attendance", a);

function renderAttendance() {
  const data = loadAttendance();
  const min = Math.min(99, Math.max(50, Number(store.get("minAttend", 75)) || 75));
  if (document.activeElement !== $("minAttend")) $("minAttend").value = min;
  const now = new Date();
  const date = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
  const nowMin = now.getHours() * 60 + now.getMinutes();

  // Today's classes that have started can be marked. Pressing the same choice again clears it.
  const started = classes.filter(c => c.day === todayName() && toMinutes(c.start) <= nowMin);
  $("markList").replaceChildren(...started.map(c => {
    const key = `${date}|${c.start}|${c.subject}`;
    const row = el("div", "task");
    const actions = el("div", "marks");
    for (const [value, label] of [["yes", "Attended"], ["no", "Missed"]]) {
      const chosen = data.marks[key] === value;
      const b = button(chosen ? "btn" : "btn ghost", label, () => {
        const next = loadAttendance();
        if (chosen) delete next.marks[key]; else next.marks[key] = value;
        saveAttendance(next);
        renderAttendance();
      });
      b.setAttribute("aria-pressed", chosen);
      actions.append(b);
    }
    row.append(el("strong", "", `${c.subject} (${clock(toMinutes(c.start))})`), actions);
    return row;
  }));

  const subjects = [...new Set(classes.map(c => c.subject))];
  const select = $("pastForm").subject;
  if ([...select.options].map(o => o.value).join("|") !== subjects.join("|"))
    select.replaceChildren(...subjects.map(s => new Option(s, s)));

  $("attendList").replaceChildren(...(subjects.length ? subjects.map(subject => {
    const past = data.past[subject] || { attended: 0, total: 0 };
    const marks = Object.entries(data.marks).filter(([key]) => key.split("|").slice(2).join("|") === subject);
    const attended = past.attended + marks.filter(([, v]) => v === "yes").length;
    const total = past.total + marks.length;
    const s = attendanceStatus(attended, total, min);
    const text = !total ? "No record yet" : !s.ok ? `Attend the next ${s.mustAttend} to reach ${min}%`
      : s.canMiss ? `You can miss ${s.canMiss} more` : "Do not miss the next class";
    const row = el("div", s.ok ? "subject-row" : "subject-row low");
    const bar = el("div", "bar");
    const fill = el("i");
    fill.style.width = (s.percent || 0) + "%";
    bar.append(fill);
    row.append(el("strong", "", subject), el("span", "", total ? `${s.percent}% (${attended}/${total})` : ""), bar, el("small", "", text));
    return row;
  }) : [el("p", "muted", "Add your timetable to track attendance.")]));
}

$("minAttend").addEventListener("change", () => { store.set("minAttend", Number($("minAttend").value)); renderAttendance(); });
$("pastForm").addEventListener("submit", e => {
  e.preventDefault();
  const form = e.target;
  const total = Number(form.total.value), attended = Number(form.attended.value);
  form.attended.setCustomValidity(attended > total ? "Cannot be more than classes held." : "");
  if (!form.reportValidity()) return;
  const data = loadAttendance();
  data.past[form.subject.value] = { attended, total };
  saveAttendance(data);
  form.total.value = form.attended.value = "";
  renderAttendance();
});
$("pastForm").attended.addEventListener("input", e => e.target.setCustomValidity(""));
renderAttendance();
