// Scrolling through #dive moves the camera into the laptop screen.
(() => {
  const dive = document.getElementById("dive"), stage = dive.querySelector(".stage"), laptop = dive.querySelector(".laptop"),
    screen = dive.querySelector(".screen");
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const mix = (a, b, t) => a + (b - a) * t;
  function frame() {
    if (!dive.offsetParent) return;
    const w = stage.clientWidth, h = stage.clientHeight;
    const travel = dive.offsetHeight - h;
    const raw = calm.matches || travel <= 0 ? 0 : Math.min(1, Math.max(0, -dive.getBoundingClientRect().top / (travel * 0.8)));
    const p = raw * raw * (3 - 2 * raw);
    const narrow = w < 700;
    const start = Math.min(w * 0.86 / laptop.offsetWidth, h * (narrow ? 0.42 : 0.38) / laptop.offsetHeight);
    const end = Math.min((w - 16) / screen.offsetWidth, (h - (narrow ? 190 : 100)) / screen.offsetHeight);
    const scale = mix(start, end, p);
    const centre = screen.offsetTop + screen.offsetHeight / 2;
    const y = mix(h * (narrow ? 0.55 : 0.64), h / 2 + (narrow ? -20 : 24), p) - centre * scale;
    laptop.style.transform = `translate(${w / 2 - laptop.offsetWidth * scale / 2}px, ${y}px) scale(${scale})`;
    stage.style.setProperty("--p", p);
    stage.classList.toggle("deep", p > 0.4);
  }
  addEventListener("scroll", frame, { passive: true });
  addEventListener("resize", frame);
  document.querySelectorAll("[data-tab], #seeBtn").forEach(b => b.addEventListener("click", () => requestAnimationFrame(frame)));
  frame();
})();
