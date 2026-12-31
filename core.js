/* Pure logic: no page access, so it can be tested on its own. */
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

const toMinutes = t => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };

// Accepts "8:30", "08:30", "2:00 pm". Returns "HH:MM" or "" if unreadable.
function cleanTime(value) {
  const m = String(value ?? "").trim().match(/^(\d{1,2})[:.](\d{2})\s*([ap])?\.?(m\.?)?$/i);
  if (!m) return "";
  let h = Number(m[1]);
  const min = Number(m[2]);
  if (m[3]) h = (h % 12) + (m[3].toLowerCase() === "p" ? 12 : 0);
  if (h > 23 || min > 59) return "";
  return `${String(h).padStart(2, "0")}:${m[2]}`;
}

function cleanDay(value) {
  const key = String(value ?? "").trim().slice(0, 3).toLowerCase();
  return DAYS.find(d => d.slice(0, 3).toLowerCase() === key) || "";
}

function cleanClass(c) {
  return {
    subject: String(c?.subject ?? "").trim(),
    day: cleanDay(c?.day),
    start: cleanTime(c?.start),
    end: cleanTime(c?.end),
    room: String(c?.room ?? "").trim()
  };
}

const isValid = c => Boolean(c.subject && c.day && c.start && (!c.end || toMinutes(c.end) > toMinutes(c.start)));

const sortClasses = list => [...list].sort((a, b) =>
  DAYS.indexOf(a.day) - DAYS.indexOf(b.day) || toMinutes(a.start) - toMinutes(b.start));

const endMinutes = c => c.end ? toMinutes(c.end) : toMinutes(c.start) + 60;

function findClashes(list) {
  const out = [];
  for (let i = 0; i < list.length; i++)
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      if (a.day === b.day && toMinutes(a.start) < endMinutes(b) && toMinutes(b.start) < endMinutes(a))
        out.push(`${a.day}: ${a.subject} (${a.start}) overlaps ${b.subject} (${b.start})`);
    }
  return out;
}

const describe = c => `${c.subject}, ${c.day} ${c.start}${c.end ? "-" + c.end : ""}${c.room ? ", " + c.room : ""}`;

function compare(oldList, newList) {
  const before = oldList.map(describe), after = newList.map(describe);
  return { added: after.filter(x => !before.includes(x)), removed: before.filter(x => !after.includes(x)) };
}

// Next date and time this weekly class starts, strictly after `now`.
function nextStart(c, now) {
  const today = (now.getDay() + 6) % 7; // Monday = 0
  const d = new Date(now);
  d.setDate(d.getDate() + ((DAYS.indexOf(c.day) - today + 7) % 7));
  const [h, m] = c.start.split(":").map(Number);
  d.setHours(h, m, 0, 0);
  if (d <= now) d.setDate(d.getDate() + 7);
  return d;
}

const pad = n => String(n).padStart(2, "0");
const stamp = d => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`;
const escapeIcs = s => s.replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/[,;]/g, "\\$&");

// iCalendar lines may be at most 75 bytes; longer ones continue after a space.
function fold(line) {
  const enc = new TextEncoder();
  let out = "", size = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (size + n > 75) { out += "\r\n "; size = 1; }
    out += ch;
    size += n;
  }
  return out;
}

function buildIcs(list, lead, now) {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//ClassClock//EN", "CALSCALE:GREGORIAN"];
  const utc = now.toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
  list.forEach((c, i) => {
    const start = nextStart(c, now);
    const end = new Date(start.getTime() + (endMinutes(c) - toMinutes(c.start)) * 60000);
    lines.push("BEGIN:VEVENT",
      `UID:${c.day}-${c.start.replace(":", "")}-${i}-${encodeURIComponent(c.subject).slice(0, 30)}@classclock`,
      `DTSTAMP:${utc}`, `DTSTART:${stamp(start)}`, `DTEND:${stamp(end)}`, "RRULE:FREQ=WEEKLY",
      `SUMMARY:${escapeIcs(c.subject)}`);
    if (c.room) lines.push(`LOCATION:${escapeIcs(c.room)}`);
    lines.push("BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${escapeIcs(c.subject)}`,
      `TRIGGER:-PT${lead}M`, "END:VALARM", "END:VEVENT");
  });
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}

// Pulls the class list out of the AI reply, even if it is wrapped in code fences.
function parseReply(text) {
  const from = text.indexOf("{"), to = text.lastIndexOf("}");
  const data = JSON.parse(text.slice(from, to + 1));
  if (!Array.isArray(data.classes)) throw new Error("No class list");
  return data.classes.map(cleanClass);
}

// Free time between one day's classes. Overlapping classes are merged first.
function findGaps(list) {
  const gaps = [];
  let busyUntil = null;
  for (const c of sortClasses(list)) {
    if (busyUntil !== null && toMinutes(c.start) > busyUntil) gaps.push({ from: busyUntil, to: toMinutes(c.start) });
    busyUntil = Math.max(busyUntil ?? 0, endMinutes(c));
  }
  return gaps;
}

// Puts the most urgent assignments into free gaps. Each assignment is suggested once.
function planGaps(gaps, tasks) {
  const left = [...tasks].sort((a, b) => (a.due ?? Infinity) - (b.due ?? Infinity));
  return gaps.map(gap => {
    let free = gap.to - gap.from;
    const picks = [];
    for (let i = 0; i < left.length; i++)
      if (left[i].minutes <= free) { free -= left[i].minutes; picks.push(left.splice(i--, 1)[0]); }
    return { ...gap, picks };
  });
}

// Classroom gives due dates and times in UTC. Without a time, use the end of that day.
function classroomDue(work) {
  const d = work.dueDate;
  if (!d) return null;
  if (!work.dueTime) return new Date(d.year, d.month - 1, d.day, 23, 59).getTime();
  return Date.UTC(d.year, d.month - 1, d.day, work.dueTime.hours || 0, work.dueTime.minutes || 0);
}

// How many more classes can be missed, or must be attended, to meet the minimum percentage.
function attendanceStatus(attended, total, min) {
  const percent = total ? Math.round(attended * 1000 / total) / 10 : null;
  const ok = attended * 100 >= min * total;
  return {
    percent, ok,
    canMiss: ok ? Math.max(0, Math.floor(attended * 100 / min - total)) : 0,
    mustAttend: ok ? 0 : Math.ceil((min * total - 100 * attended) / (100 - min))
  };
}

if (typeof module !== "undefined") module.exports = { attendanceStatus, planGaps, classroomDue, findGaps, cleanTime, cleanDay, cleanClass, isValid, findClashes, compare, nextStart, buildIcs, parseReply };
