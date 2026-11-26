import "./style.css";
import { createPickCheck, data } from "../core";
import type { CheckResult, Mode, Order, SearchResult } from "../core";
import { runDemo } from "./demo";

// The order on screen. The dose is an example for the demo.
export const ORDER: Order = { drug: "midazolam", dose: "2 mg", route: "IV", reason: "anxiety before a scan" };

const pc = createPickCheck(data);

type PullKind = "ok" | "wrong" | "override";
const state = {
  mode: "today" as Mode,
  query: "",
  selected: null as string | null,
  stop: null as CheckResult | null,
  pull: null as { name: string; kind: PullKind } | null,
};

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const el = {
  mode: $<HTMLDivElement>(".mode"),
  modeBtns: [...document.querySelectorAll<HTMLButtonElement>(".mode-btn")],
  q: $<HTMLInputElement>("#q"),
  results: $<HTMLDivElement>("#results"),
  stop: $<HTMLDivElement>("#stop"),
  stopSub: $<HTMLParagraphElement>("#stop-sub"),
  reasons: $<HTMLUListElement>("#reasons"),
  pullInstead: $<HTMLButtonElement>("#pull-instead"),
  overrideOpen: $<HTMLButtonElement>("#override-open"),
  overrideForm: $<HTMLFormElement>("#override"),
  ovReason: $<HTMLInputElement>("#ov-reason"),
  ovInitials: $<HTMLInputElement>("#ov-initials"),
  ovSubmit: $<HTMLButtonElement>("#ov-submit"),
  ovError: $<HTMLParagraphElement>("#ov-error"),
  pull: $<HTMLElement>("#pull"),
  banner: $<HTMLDivElement>("#banner"),
  drawer: $<HTMLDivElement>("#drawer"),
  trayLabel: $<HTMLSpanElement>("#tray-label"),
};

const ICON_SEARCH =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 10h18M3 15h18M10 7h4M10 12.5h4M10 17.5h4"/></svg>';

function escapeHtml(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

let lastList = "";
function renderResults() {
  // Rows slide in when the list changes, not on every redraw.
  const key = `${state.mode}|${state.query}`;
  el.results.classList.toggle("still", key === lastList);
  lastList = key;
  const hits: SearchResult[] = pc.search(state.query, { mode: state.mode, order: ORDER });
  el.results.hidden = state.stop !== null;
  if (!state.query.trim()) {
    el.results.innerHTML = `<div class="empty">${ICON_SEARCH}Type the first letters</div>`;
    return;
  }
  if (hits.length === 0) {
    el.results.innerHTML = `<div class="empty">${ICON_SEARCH}No match</div>`;
    return;
  }
  el.results.innerHTML = hits
    .map((r, i) => {
      const tags: string[] = [];
      if (r.ordered) tags.push('<span class="tag tag-ordered">Ordered</span>');
      if (!r.ordered && r.lookalike) tags.push('<span class="tag tag-look">Look-alike</span>');
      // The ordered drug may be high alert too (midazolam is), but the tag is
      // there to warn about drugs that were not ordered.
      if (!r.ordered && r.highAlert) tags.push(`<span class="tag tag-high">High alert</span>`);
      const selected = state.mode === "today" && state.selected === r.name;
      const pulled = state.pull?.name === r.name ? ` pulled-${state.pull.kind}` : "";
      const action = selected ? `<span class="row-action" data-action="override">Override</span>` : "";
      return `<div class="row${r.ordered ? " ordered" : ""}${selected ? " selected" : ""}${pulled}" role="button" tabindex="0" data-name="${escapeHtml(r.name)}" style="animation-delay:${Math.min(i, 12) * 22}ms">
        <span class="row-name">${escapeHtml(r.display)}</span>
        ${tags.length ? `<span class="tags">${tags.join("")}</span>` : ""}${action}
      </div>`;
    })
    .join("");
}

function renderStop() {
  const s = state.stop;
  el.stop.hidden = s === null;
  if (!s) return;
  el.stopSub.textContent = "This is not the order.";
  el.reasons.innerHTML = s.reasons
    .map((r) => {
      const cls = r.code === "high_alert" ? "high" : r.code === "lookalike" ? "look" : "";
      const mark = r.code === "high_alert" ? "!" : r.code === "lookalike" ? "Aa" : r.code === "class" ? "≠" : "×";
      return `<li class="${cls}"><span class="dot" aria-hidden="true">${mark}</span><span>${escapeHtml(r.text)}</span></li>`;
    })
    .join("");
  el.pullInstead.textContent = `Pull ${pc.displayName(s.order)} instead`;
}

function renderPull() {
  const p = state.pull;
  el.drawer.className = "drawer d3 target" + (p ? ` open ${p.kind}` : "");
  el.pull.classList.toggle("show", p !== null);
  el.banner.hidden = p === null;
  if (!p) return;
  el.trayLabel.textContent = pc.displayName(p.name);
  el.banner.className = `banner ${p.kind}`;
  const icon = el.banner.querySelector(".banner-icon")!;
  const title = el.banner.querySelector(".banner-title")!;
  const sub = el.banner.querySelector(".banner-sub")!;
  if (p.kind === "ok") {
    icon.textContent = "✓";
    title.textContent = "Matches the order";
    sub.textContent = `${p.name} ${ORDER.dose} ${ORDER.route}`;
  } else if (p.kind === "wrong") {
    icon.textContent = "!";
    title.textContent = "Wrong drug";
    sub.textContent = `${p.name} pulled, ${ORDER.drug} ordered`;
  } else {
    icon.textContent = "!";
    title.textContent = "Override saved";
    sub.textContent = `${p.name}, reason and initials in the audit log`;
  }
}

function render() {
  el.mode.dataset.mode = state.mode;
  for (const b of el.modeBtns) b.setAttribute("aria-checked", String(b.dataset.mode === state.mode));
  renderResults();
  renderStop();
  renderPull();
}

// Actions, used by both the page and the demo script.
export const app = {
  el,
  state,
  setMode(mode: Mode) {
    state.mode = mode;
    state.query = "";
    state.selected = null;
    state.stop = null;
    state.pull = null;
    el.q.value = "";
    el.overrideForm.hidden = true;
    render();
  },
  setQuery(q: string) {
    state.query = q;
    state.selected = null;
    state.stop = null;
    state.pull = null;
    if (el.q.value !== q) el.q.value = q;
    render();
  },
  pick(name: string) {
    if (state.pull) return;
    if (state.mode === "today") {
      state.selected = name;
      render();
      return;
    }
    const result = pc.checkPick(ORDER, name);
    if (result.verdict === "ok") app.pullDrug(name, "ok");
    else {
      state.stop = result;
      el.overrideForm.hidden = true;
      el.ovReason.value = "";
      el.ovInitials.value = "";
      el.ovError.hidden = true;
      el.ovSubmit.disabled = true;
      render();
    }
  },
  /** Today's cabinet: the override opens the drawer, no questions asked. */
  todayOverride() {
    if (!state.selected) return;
    const same = pc.checkPick(ORDER, state.selected).verdict === "ok";
    app.pullDrug(state.selected, same ? "ok" : "wrong");
  },
  pullInstead() {
    if (!state.stop) return;
    app.pullDrug(state.stop.order, "ok");
  },
  pullDrug(name: string, kind: PullKind) {
    state.stop = null;
    state.selected = null;
    state.pull = { name, kind };
    render();
  },
  reset() {
    app.setMode(state.mode);
  },
};

// Wire up the page.
for (const b of el.modeBtns) b.addEventListener("click", () => app.setMode(b.dataset.mode as Mode));
el.q.addEventListener("input", () => app.setQuery(el.q.value));
el.results.addEventListener("click", (e) => {
  const target = e.target as HTMLElement;
  const row = target.closest<HTMLElement>(".row");
  if (!row) return;
  if (target.closest("[data-action=override]")) app.todayOverride();
  else app.pick(row.dataset.name!);
});
el.results.addEventListener("keydown", (e) => {
  const row = (e.target as HTMLElement).closest<HTMLElement>(".row");
  if (!row || (e.key !== "Enter" && e.key !== " ")) return;
  e.preventDefault();
  if (state.mode === "today" && state.selected === row.dataset.name) app.todayOverride();
  else app.pick(row.dataset.name!);
});
el.pullInstead.addEventListener("click", () => app.pullInstead());
el.overrideOpen.addEventListener("click", () => {
  el.overrideForm.hidden = false;
  el.ovReason.focus();
});
const validate = () => {
  el.ovSubmit.disabled = el.ovReason.value.trim().length < 4 || !/^[A-Za-z]{2,3}$/.test(el.ovInitials.value.trim());
};
el.ovReason.addEventListener("input", validate);
el.ovInitials.addEventListener("input", validate);
el.overrideForm.addEventListener("submit", (e) => {
  e.preventDefault();
  if (!state.stop) return;
  const r = pc.override(state.stop, { reason: el.ovReason.value, secondPerson: el.ovInitials.value });
  if (!r.ok) {
    el.ovError.textContent = r.error;
    el.ovError.hidden = false;
    return;
  }
  app.pullDrug(r.entry.picked, "override");
});

render();

if (new URLSearchParams(location.search).get("demo") === "1") runDemo(app);
