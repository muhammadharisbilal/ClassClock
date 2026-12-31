# ClassClock Web

Turns a picture of a university timetable into a weekly schedule with reminders.
ICT group project, Department of Cyber Security, NUTECH.

**Team:** Muhammad Haris Bilal, Abdul Moiz Hashmi, Ghazala Ghazal, Hirra Ameer, Babar Ali

## User guide
1. Get a free Gemini API key from https://aistudio.google.com/apikey and paste it into the key box.
2. Tap **Scan New**, optionally type your section, choose the timetable picture and press **Read with AI**.
3. Check every class against the picture, fix mistakes, then **Save schedule**.
4. Press **Manage → Add All Classes to Calendar** and open the downloaded file, or turn on browser reminders.

No key? Use **Type classes myself** or **Try sample**.

When a new timetable arrives, upload it. The review step lists what changed before you save.

## Screens
The home screen has a scroll animation (dive.js) that moves into a laptop showing your week.
**Today** (next-class countdown, stats, free-gap finder), **Timetable** (by day or full week) and **Manage** (upload, calendar, reminders, four themes: Solarized, Nord, Gruvbox, Catppuccin Latte).

## Run on your computer
In this folder run `python -m http.server 8000`, then open http://localhost:8000

## Host on GitHub Pages
1. Create a public repository and upload all files in this folder to its root.
2. Open **Settings → Pages**, choose **Deploy from a branch**, then `main` and `/ (root)`.
3. Wait a minute or two and open the address GitHub shows.

## Files
| File | Purpose |
|---|---|
| index.html | Page structure |
| style.css | Design (light and dark, phone friendly) |
| core.js | Time checks, clashes, changes, calendar file |
| app.js | Upload, Gemini request, review, schedule, reminders |
| sw.js | Lets phones show notifications |
| test.js | Tests: `node test.js` |

## Privacy and security
- The API key is never written in the code. Each user enters their own; it stays in their browser.
- Never upload a key to GitHub. On a shared computer, clear the key box after use.
- The picture is sent to Google's Gemini API. On the free tier Google may use it to improve its products, so crop out names or phone numbers.
- Text read from the picture is shown as plain text, never run as HTML.

## Limitations
- Browser reminders need the page to stay open, and phones may pause background tabs. The calendar file is the reliable option.
- AI can misread a timetable, so always review.
- Calendar events repeat weekly with no end date. After a timetable change or semester end, delete the old events (importing into a separate calendar makes this easy).

## Ask ClassClock
Voice (where the browser supports it) or typed questions about your week. It can propose a timetable change, which you review before saving. Speech is processed by the browser's speech service and questions are sent to Gemini.

## Attendance tracker
Mark today's classes Attended or Missed, or enter earlier totals. It counts class sessions, not credit hours, and the minimum percentage is adjustable.

## Google Classroom import
1. In Google Cloud Console create a project and enable the **Google Classroom API**.
2. Set up the OAuth consent screen (External, Testing) and add your accounts as **Test users**.
3. Create an **OAuth client ID** of type Web application with the authorised JavaScript origin `https://muhammadharisbilal.github.io`.
4. Put the Client ID in `config.js` as `GOOGLE_CLIENT_ID`. Do not use the client secret.

School accounts may be blocked by the university administrator.

## Built-in AI (no key for users)
1. In the Cloudflare dashboard create a Worker, paste `worker.js` and deploy.
2. In the Worker's settings add a **Secret** named `GEMINI_API_KEY`.
3. Put the Worker address in `config.js` as `PROXY_URL` and push.

Keep the Gemini project on the free tier so misuse cannot create charges. The origin check blocks other websites, not someone who fakes the request.
