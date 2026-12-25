const assert = require("assert");
const c = require("./core.js");
assert.strictEqual(c.cleanTime("2:00 pm"), "14:00");
assert.strictEqual(c.cleanTime("12:15 am"), "00:15");
assert.strictEqual(c.cleanTime("25:00"), "");
assert.strictEqual(c.cleanDay("tue"), "Tuesday");
const a = c.cleanClass({ subject: "Maths, I", day: "Mon", start: "9:00", end: "10:00", room: "A;1" });
const b = c.cleanClass({ subject: "ICT", day: "Monday", start: "09:30", end: "10:30" });
assert(c.isValid(a));
assert(!c.isValid({ ...a, end: "08:00" }));
assert.strictEqual(c.findClashes([a, b]).length, 1);
assert.strictEqual(c.compare([a], [a, b]).added.length, 1);
const monday = new Date(2026, 11, 28, 9, 0); // a Monday, exactly at class time
assert.strictEqual(c.nextStart(a, monday).getDate(), 4);
const ics = c.buildIcs([a], 10, new Date(2026, 11, 28, 8, 0));
assert(ics.includes("DTSTART:20261228T090000") && ics.includes("TRIGGER:-PT10M"));
assert(ics.includes("SUMMARY:Maths\\, I") && ics.includes("LOCATION:A\\;1"));
assert.strictEqual(c.parseReply('```json\n{"classes":[{"subject":"X","day":"fri","start":"8:00"}]}\n```')[0].day, "Friday");
console.log("All tests passed");
