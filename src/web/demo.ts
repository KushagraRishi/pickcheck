// ?demo=1 plays the whole story by itself, then loops. About 43 seconds a loop.
//
//   1 today-profile         Today, Profile: "ve" finds nothing, the order is not checked yet.
//   2 today-override        Today, Override: "ve", vecuronium is first, the drawer opens. Wrong drug.
//   3 pickcheck-brand       PickCheck: "versed" finds midazolam and says it is on the orders.
//   4 pickcheck-hard-stop   PickCheck: "ve", vecuronium picked anyway. Hard stop, with reasons.
//   5 pickcheck-scan-wrong  A vecuronium vial is scanned: "This vial is vecuronium, not midazolam."
//   6 pickcheck-right-drug  Midazolam is pulled, the drawer opens, the scan matches.
//
// The step name is on window.__demoStep, and each step's start time (ms from
// the start of the loop) is pushed to window.__demoLog, so a recorder can time it.
// The barcode scans in steps 5 and 6 are real: the test vial image is decoded.

import type { app as App } from "./main";

type AppT = typeof App;

export const DEMO_STEPS = ["today-profile", "today-override", "pickcheck-brand", "pickcheck-hard-stop", "pickcheck-scan-wrong", "pickcheck-right-drug"] as const;
type Step = (typeof DEMO_STEPS)[number];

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
  const w = window as unknown as Record<string, unknown>;
  document.body.classList.add("is-demo");
  const cursor = document.querySelector<HTMLDivElement>("#cursor")!;
  const pauseBtn = document.querySelector<HTMLButtonElement>("#demo-pause")!;
  const caption = document.querySelector<HTMLDivElement>("#caption")!;
  const caret = document.querySelector<HTMLSpanElement>("#caret")!;
  const search = document.querySelector<HTMLLabelElement>("#search")!;
  const screen = document.querySelector<HTMLElement>(".screen")!;
  const input = app.el.q;
  input.readOnly = true;
  cursor.hidden = false;
  pauseBtn.hidden = false;
  pauseBtn.addEventListener("click", () => {
    paused = !paused;
    w.__demoPaused = paused;
    pauseBtn.textContent = paused ? "Play" : "Pause";
    pauseBtn.setAttribute("aria-label", paused ? "Play demo" : "Pause demo");
  });

  // Progress marks: one dash for each step.
  const marks = document.createElement("div");
  marks.className = "demo-step";
  marks.setAttribute("aria-hidden", "true");
  marks.innerHTML = DEMO_STEPS.map(() => "<i></i>").join("");
  document.body.appendChild(marks);

  w.__demoSteps = [...DEMO_STEPS];
  w.__demoLoop = 0;
  w.__demoLog = [] as { step: Step; at: number }[];
  let loopStart = performance.now();
  function step(name: Step) {
    w.__demoStep = name;
    (w.__demoLog as { step: Step; at: number }[]).push({ step: name, at: Math.round(performance.now() - loopStart) });
    const i = DEMO_STEPS.indexOf(name);
    [...marks.children].forEach((m, k) => m.classList.toggle("on", k <= i));
    document.dispatchEvent(new CustomEvent("demostep", { detail: name }));
  }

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

  const q = (sel: string) => document.querySelector(sel);

  async function moveTo(target: Element | null, fx = 0.5, fy = 0.55, ms = 650) {
    if (!target) return;
    const r0 = target.getBoundingClientRect();
    if (r0.top < 0 || r0.bottom > window.innerHeight) {
      // Centre it above the floating Pause (about 5rem at the bottom), so Pause never covers it.
      const top = r0.top + window.scrollY + r0.height / 2 - (window.innerHeight - 80) / 2;
      window.scrollTo({ top: Math.max(0, top), behavior: reduced ? "auto" : "smooth" });
      await wait(450);
    }
    const r = target.getBoundingClientRect();
    cursor.style.transitionDuration = reduced ? "0ms" : `${ms}ms`;
    setCursor(r.left + r.width * fx, r.top + r.height * fy);
    await wait(reduced ? 150 : ms);
  }

  async function click(action: () => void | Promise<void>) {
    cursor.classList.remove("click");
    void cursor.offsetWidth;
    cursor.classList.add("click");
    await wait(160);
    await action();
    await wait(120);
  }

  async function focusSearch() {
    await moveTo(input, 0.3, 0.55, 600);
    await click(() => search.classList.add("active"));
    caret.hidden = false;
    placeCaret();
  }

  async function type(text: string, perKey = 240) {
    search.classList.add("active");
    caret.hidden = false;
    placeCaret();
    await wait(200);
    for (let i = 1; i <= text.length; i++) {
      app.setQuery(text.slice(0, i));
      placeCaret();
      await wait(perKey);
    }
  }

  function blurSearch() {
    caret.hidden = true;
    search.classList.remove("active");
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

  /** Waits until the scan has an answer on screen. */
  async function scanDone() {
    for (let i = 0; i < 200; i++) {
      if (app.state.scan && !app.state.scanBusy) return;
      if (app.state.scanError) return;
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  const row = (name: string) => q(`.row[data-name="${name}"]`);
  const scenario = app.state.patient;

  for (;;) {
    loopStart = performance.now();
    (w.__demoLog as unknown[]).length = 0;
    screen.classList.remove("fade-out");

    // 1. Today, Profile: the order is not checked yet, so it is not in the list.
    step("today-profile");
    app.setPatient(scenario);
    app.setSystem("today");
    app.setMode("profile");
    blurSearch();
    say("Today. Profile shows checked orders only.");
    await wait(1200);
    await focusSearch();
    await type("ve");
    say("No Versed in the list.");
    await wait(1700);

    // 2. Today, Override: two letters, the first row, the drawer opens.
    step("today-override");
    await moveTo(q('.tab[data-mode="override"]'), 0.5, 0.5, 600);
    await click(() => app.setMode("override"));
    blurSearch();
    say("Override. Search every drug.");
    await wait(500);
    await focusSearch();
    await type("ve");
    await wait(900);
    await moveTo(row("vecuronium"), 0.3);
    await click(() => app.pick("vecuronium"));
    await wait(300);
    await moveTo(q("[data-action=today-override]"), 0.5, 0.5, 500);
    await click(() => app.todayOverride());
    blurSearch();
    say("Wrong drug. No warning.", "danger");
    await wait(2300);

    // 3. PickCheck: the brand name finds the generic, and the order is known.
    step("pickcheck-brand");
    await moveTo(q('.mode-btn[data-system="pickcheck"]'), 0.5, 0.5, 700);
    await click(() => app.setSystem("pickcheck"));
    say("With PickCheck", "safe");
    await wait(500);
    await focusSearch();
    await type("versed", 190);
    say("Versed is midazolam. It is on the orders.", "safe");
    await wait(2800);

    // 4. PickCheck: the same two letters, and vecuronium is picked anyway.
    step("pickcheck-hard-stop");
    app.setQuery("");
    placeCaret();
    say("Now the same two letters as before.");
    await wait(250);
    await type("ve");
    await wait(1300);
    await moveTo(row("vecuronium"), 0.3);
    await click(() => app.pick("vecuronium"));
    blurSearch();
    say("Hard stop. The drawer stays locked.", "danger");
    await moveTo(q(".stop .stop-sub"), 1.6, 0.5, 700);
    await wait(3900);

    // 5. Scan check: a vecuronium vial in hand.
    step("pickcheck-scan-wrong");
    await moveTo(q("#scan-open"), 0.5, 0.5, 700);
    await click(() => app.openScan());
    say("Scan the vial in your hand.");
    await wait(500);
    await moveTo(q('[data-id="vecuronium-10mg"]'), 0.5, 0.5, 600);
    await click(() => app.scanTestVial("vecuronium-10mg"));
    await scanDone();
    say("The barcode says vecuronium.", "danger");
    await moveTo(q(".scan-head h2"), 1.4, 0.5, 600);
    await wait(3000);

    // 6. The right drug: pull midazolam, the drawer opens, the scan matches.
    step("pickcheck-right-drug");
    await click(() => app.closeScan());
    await moveTo(q("[data-action=pull-instead]"), 0.5, 0.55, 700);
    await click(() => app.pullInstead());
    say("Midazolam. The drawer opens.", "safe");
    await wait(1700);
    await moveTo(q("[data-action=scan-open]"), 0.5, 0.5, 600);
    await click(() => app.openScan());
    await wait(350);
    await moveTo(q('[data-id="midazolam-2mg"]'), 0.5, 0.5, 550);
    await click(() => app.scanTestVial("midazolam-2mg"));
    await scanDone();
    say("Scan matches. Right drug, right dose.", "safe");
    await moveTo(q(".scan-head h2"), 1.4, 0.5, 600);
    await wait(3300);

    w.__demoLoop = (w.__demoLoop as number) + 1;
    w.__demoLastLoopMs = Math.round(performance.now() - loopStart);
    screen.classList.add("fade-out");
    await wait(1000);
    app.closeScan();
    say(null);
  }
}
