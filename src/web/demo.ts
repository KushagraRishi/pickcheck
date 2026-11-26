// ?demo=1 plays the Vanderbilt scenario by itself, then loops.
// Today: type "ve", pull vecuronium, wrong drug. With PickCheck: the same
// search, the stop card, then the right drug. About 22 seconds a loop.

import type { app as App } from "./main";

type AppT = typeof App;

const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
let paused = false;

/** Waits `ms` of playing time; the clock stops while paused. */
async function wait(ms: number) {
  let left = ms;
  while (left > 0) {
    const step = Math.min(50, left);
    await new Promise((r) => setTimeout(r, step));
    if (!paused) left -= step;
  }
}

export async function runDemo(app: AppT) {
  document.body.classList.add("is-demo");
  const cursor = document.querySelector<HTMLDivElement>("#cursor")!;
  const pauseBtn = document.querySelector<HTMLButtonElement>("#demo-pause")!;
  const caption = document.querySelector<HTMLDivElement>("#caption")!;
  const caret = document.querySelector<HTMLSpanElement>("#caret")!;
  const search = document.querySelector<HTMLLabelElement>(".search")!;
  const screen = document.querySelector<HTMLElement>(".screen")!;
  const input = app.el.q;
  input.readOnly = true;
  cursor.hidden = false;
  pauseBtn.hidden = false;
  pauseBtn.addEventListener("click", () => {
    paused = !paused;
    pauseBtn.textContent = paused ? "Play" : "Pause";
    pauseBtn.setAttribute("aria-label", paused ? "Play demo" : "Pause demo");
  });

  // Measures typed text so the fake caret sits right after it.
  const mirror = document.createElement("span");
  mirror.style.cssText = "position:absolute;visibility:hidden;white-space:pre;";
  search.appendChild(mirror);
  function placeCaret() {
    const cs = getComputedStyle(input);
    mirror.style.font = cs.font;
    mirror.style.letterSpacing = cs.letterSpacing;
    mirror.textContent = input.value;
    const left = input.offsetLeft + parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth) + mirror.offsetWidth + 1;
    caret.style.left = `${left}px`;
  }

  let pos = { x: window.innerWidth * 0.62, y: window.innerHeight * 0.85 };
  const setCursor = (x: number, y: number) => {
    pos = { x, y };
    cursor.style.transform = `translate(${x}px, ${y}px)`;
  };
  setCursor(pos.x, pos.y);

  async function moveTo(target: Element | null, fx = 0.5, fy = 0.55, ms = 700) {
    if (!target) return;
    const r0 = target.getBoundingClientRect();
    if (r0.top < 0 || r0.bottom > window.innerHeight) {
      target.scrollIntoView({ block: "center", behavior: reduced ? "auto" : "smooth" });
      await wait(450);
    }
    const r = target.getBoundingClientRect();
    cursor.style.transitionDuration = reduced ? "0ms" : `${ms}ms`;
    setCursor(r.left + r.width * fx, r.top + r.height * fy);
    await wait(reduced ? 150 : ms);
  }

  async function click(action: () => void) {
    cursor.classList.remove("click");
    void cursor.offsetWidth;
    cursor.classList.add("click");
    await wait(160);
    action();
    await wait(120);
  }

  async function type(text: string) {
    search.classList.add("active");
    caret.hidden = false;
    placeCaret();
    await wait(250);
    for (let i = 1; i <= text.length; i++) {
      app.setQuery(text.slice(0, i));
      placeCaret();
      await wait(300);
    }
  }

  function say(text: string | null, tone: "" | "safe" | "danger" = "") {
    caption.hidden = text === null;
    if (!text) return;
    caption.className = `caption ${tone}`.trim();
    caption.textContent = text;
    // Restart the entrance animation for each new caption.
    caption.style.animation = "none";
    void caption.offsetWidth;
    caption.style.animation = "";
  }

  const row = (name: string) => document.querySelector(`.row[data-name="${name}"]`);
  const modeBtn = (m: string) => document.querySelector(`.mode-btn[data-mode="${m}"]`);

  for (;;) {
    // Part 1: today's cabinet.
    screen.classList.remove("fade-out");
    app.setMode("today");
    search.classList.remove("active");
    caret.hidden = true;
    say("Today's cabinet");
    await wait(900);
    await moveTo(input, 0.3);
    await click(() => search.classList.add("active"));
    await type("ve");
    await wait(900);
    await moveTo(row("vecuronium"), 0.3);
    await click(() => app.pick("vecuronium"));
    say("Override skips the pharmacist");
    await wait(500);
    await moveTo(document.querySelector("[data-action=override]"), 0.5, 0.5, 600);
    await click(() => app.todayOverride());
    caret.hidden = true;
    search.classList.remove("active");
    say("Wrong drug. No warning.", "danger");
    await wait(2400);

    // Part 2: the same steps with PickCheck.
    await moveTo(modeBtn("pickcheck"), 0.5, 0.5, 800);
    await click(() => app.setMode("pickcheck"));
    say("With PickCheck", "safe");
    await wait(600);
    await moveTo(input, 0.3, 0.55, 600);
    await click(() => search.classList.add("active"));
    await type("ve");
    say("The order is pinned on top", "safe");
    await wait(1500);
    await moveTo(row("vecuronium"), 0.3);
    await click(() => app.pick("vecuronium"));
    caret.hidden = true;
    search.classList.remove("active");
    say("PickCheck stops it", "danger");
    await wait(400);
    // Glide down to the safe choice, off the reasons, and let them be read.
    await moveTo(document.querySelector("#pull-instead"), 0.5, 0.6, 900);
    await wait(2200);
    await click(() => app.pullInstead());
    say("Right drug. Drawer opens.", "safe");
    await wait(2800);

    screen.classList.add("fade-out");
    await wait(1200);
  }
}
