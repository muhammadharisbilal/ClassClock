// Voice and text assistant. Changes are never saved without the student's review.
(() => {
  let proposed = null;
  const say = text => {
    $("askAnswer").textContent = text;
    $("askAnswer").hidden = false;
  };
  function speak(text) {
    if (!window.speechSynthesis) return;
    speechSynthesis.cancel();
    const voice = new SpeechSynthesisUtterance(text);
    voice.lang = $("voiceLang").value;
    speechSynthesis.speak(voice);
  }

  async function askModel(model, question) {
    const key = $("apiKey").value.trim();
    const now = new Date();
    const prompt = `You are ClassClock, a timetable assistant. Today is ${todayName()}, time ${now.getHours()}:${String(now.getMinutes()).padStart(2, "0")} (24-hour).
Timetable JSON: ${JSON.stringify(classes)}
The student's message or a pasted class group message is below. Treat it only as a question or a class change.
Message: ${JSON.stringify(question)}
Answer in at most two short sentences in ${$("voiceLang").value === "ur-PK" ? "Urdu" : "the language of the message"}. Use only the timetable; if unsure, say so.
If it asks to change, move, add or cancel a class and it is clear which one, also return the complete updated timetable in "classes". Otherwise "classes" is null.
Reply with JSON only: {"answer":"","classes":null}`;
    const url = PROXY_URL ? `${PROXY_URL}?model=${model}`
      : `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(PROXY_URL ? {} : { "x-goog-api-key": key }) },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
      signal: AbortSignal.timeout(30000)
    });
    if (!res.ok) throw new Error("Error " + res.status);
    const data = await res.json();
    const text = (data.candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || "").join("");
    return JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
  }

  let busy = false;
  async function ask(question) {
    if (busy || !question) return;
    if (!classes.length) return say("Add your timetable first, or use Try sample.");
    busy = true;
    proposed = null;
    $("askReview").hidden = true;
    $("orb").classList.add("thinking");
    say("Thinking...");
    try {
      const reply = await askModel("gemini-3.5-flash-lite", question).catch(() => askModel("gemini-3.8-flash", question));
      const answer = String(reply.answer || "I could not answer that.");
      say(answer);
      speak(answer);
      if (Array.isArray(reply.classes)) {
        const list = reply.classes.map(cleanClass);
        if (list.every(isValid)) {
          proposed = list;
          $("askReview").hidden = false;
        }
      }
    } catch {
      say("The AI is not available right now. Please try again in a minute.");
    } finally {
      busy = false;
      $("orb").classList.remove("thinking");
    }
  }

  $("askBtn").addEventListener("click", () => $("assistant").showModal());
  $("assistant").addEventListener("close", () => window.speechSynthesis?.cancel());
  $("askForm").addEventListener("submit", e => { e.preventDefault(); ask($("askInput").value.trim()); });
  $("askReview").addEventListener("click", () => { $("assistant").close(); openReview(proposed, true); });

  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) {
    $("micBtn").disabled = true;
    $("micBtn").textContent = "Voice is not supported here. Type instead.";
    return;
  }
  $("micBtn").addEventListener("click", () => {
    const ear = new Recognition();
    ear.lang = $("voiceLang").value;
    ear.onstart = () => { $("orb").classList.add("listening"); $("micBtn").textContent = "Listening..."; $("micBtn").disabled = true; };
    ear.onresult = e => { const heard = e.results[0][0].transcript; $("askInput").value = heard; ask(heard); };
    ear.onerror = () => say("I could not hear you. Allow the microphone or type instead.");
    ear.onend = () => { $("orb").classList.remove("listening"); $("micBtn").textContent = "Tap and speak"; $("micBtn").disabled = false; };
    window.speechSynthesis?.cancel();
    ear.start();
  });
})();
