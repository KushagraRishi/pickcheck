import "./style.css";
import testBarcodes from "../../data/test-barcodes.json";
import {
  HARD_STOP_TIMEOUT_SECONDS,
  SOFT_REASONS,
  bestFit,
  brandCase,
  catalog,
  checkScan,
  createAuditLog,
  evaluatePick,
  explainIntent,
  isOnActiveOrders,
  loadBundleFromUrl,
  loadPackages,
  loadStrengths,
  orderState,
  overrideSearch,
  parseBundle,
  pendingList,
  profileSearch,
  startHardStop,
  strengthLabel,
  transition,
  type CabinetMode,
  type HardStopEvent,
  type HardStopState,
  type MedOrder,
  type PatientRecord,
  type PickDecision,
  type Product,
  type ResultRow,
  type ScanVerdict,
  type SearchOutcome,
  type Strengths,
  type System,
} from "../core/guard";
import { decode, startCamera, type CameraSession } from "./decode";
import { patients } from "./patients";

/** The person at the cabinet in this demo. */
const USER = { name: "Nurse (demo user)", initials: "RN" };

type PullKind = "ok" | "wrong" | "override";
interface Pull {
  name: string;
  kind: PullKind;
  title: string;
  sub: string;
  /** Lines for the result card in the picker. */
  lines: string[];
  canScan: boolean;
}
type Stop = Extract<PickDecision, { kind: "stop" }>;

const audit = createAuditLog({ user: USER.name });

const state = {
  system: "today" as System,
  mode: "profile" as CabinetMode,
  patient: patients[0] as PatientRecord,
  extraPatients: [] as PatientRecord[],
  query: "",
  selected: null as string | null,
  stop: null as Stop | null,
  hard: null as HardStopState | null,
  hardError: "" as string,
  softReason: null as string | null,
  pull: null as Pull | null,
  /** The drug PickCheck last guessed the nurse was after. The scan check compares against it. */
  expected: null as string | null,
  showAllOther: false,
  showAllLocked: false,
  scanOpen: false,
  scan: null as ScanVerdict | null,
  scanBusy: false,
  scanPreview: null as string | null,
  scanError: "" as string,
  cameraOn: false,
};

let strengths: Strengths | null = null;
loadStrengths().then((s) => {
  strengths = s;
});

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const el = {
  system: $<HTMLDivElement>("#system"),
  systemBtns: [...document.querySelectorAll<HTMLButtonElement>("#system .mode-btn")],
  tabs: [...document.querySelectorAll<HTMLButtonElement>("#tabs .tab")],
  tabNote: $<HTMLSpanElement>("#tab-note"),
  scanOpen: $<HTMLButtonElement>("#scan-open"),
  search: $<HTMLLabelElement>("#search"),
  q: $<HTMLInputElement>("#q"),
  body: $<HTMLDivElement>("#body"),
  pull: $<HTMLElement>("#pull"),
  banner: $<HTMLDivElement>("#banner"),
  drawer: $<HTMLDivElement>("#drawer"),
  lock: $<HTMLSpanElement>("#lock"),
  trayLabel: $<HTMLSpanElement>("#tray-label"),
  patientName: $<HTMLHeadingElement>("#patient-name"),
  patientLine: $<HTMLParagraphElement>("#patient-line"),
  patientWhy: $<HTMLParagraphElement>("#patient-why"),
  synthetic: $<HTMLSpanElement>("#synthetic"),
  orders: $<HTMLUListElement>("#orders"),
  log: $<HTMLElement>("#log"),
  logList: $<HTMLOListElement>("#log-list"),
  logCount: $<HTMLSpanElement>("#log-count"),
  patients: $<HTMLDivElement>("#patients"),
  patientList: $<HTMLDivElement>("#patient-list"),
  fhirUrl: $<HTMLInputElement>("#fhir-url"),
  fhirText: $<HTMLTextAreaElement>("#fhir-text"),
  fhirErrors: $<HTMLUListElement>("#fhir-errors"),
  scrim: $<HTMLDivElement>("#scrim"),
};

const ICON_SEARCH =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 10h18M3 15h18M10 7h4M10 12.5h4M10 17.5h4"/></svg>';
const ICON_LOCK = '<svg class="lock-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/></svg>';
const ICON_STOP =
  '<span class="stop-sign" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M8.2 2h7.6L22 8.2v7.6L15.8 22H8.2L2 15.8V8.2z" /><path class="bar" d="M7 12h10" /></svg></span>';

function esc(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}
const cap = (s: string) => (/^[a-z]+[A-Z]/.test(s.split(" ")[0]) ? s : s.charAt(0).toUpperCase() + s.slice(1));
/** "midazolam <span>(Versed)</span>" */
function nameHtml(generic: string, brand?: string | null) {
  const b = brand === undefined ? catalog.mainBrand(generic) : brand;
  return `${esc(catalog.displayName(generic))}${b ? ` <span class="row-brand">(${esc(brandCase(b))})</span>` : ""}`;
}
const orderLabel = (o: MedOrder) => catalog.label(o.drug!, o.brand);

// ---------------------------------------------------------------- patient card

function renderPatient() {
  const p = state.patient;
  el.patientName.textContent = p.name;
  el.patientLine.textContent = [p.location, p.age !== null ? `Age ${p.age}` : null].filter(Boolean).join(" · ");
  el.patientWhy.textContent = p.visitReason ?? "";
  el.synthetic.hidden = !p.synthetic;
  const rank = { pending: 0, verified: 1, "on-hold": 2, inactive: 3 } as const;
  const orders = [...p.orders].sort((a, b) => rank[orderState(a)] - rank[orderState(b)]);
  el.orders.innerHTML = orders
    .map((o) => {
      const s = orderState(o);
      const name = o.drug ? nameHtml(o.drug, o.brand ?? null) : esc(o.written);
      const tag =
        !o.drug ? '<span class="pill pill-quiet">Not matched</span>'
        : s === "pending" ? '<span class="pill pill-wait">Waiting for pharmacy</span>'
        : s === "on-hold" ? '<span class="pill pill-quiet">On hold</span>'
        : s === "inactive" ? '<span class="pill pill-quiet">Stopped</span>'
        : "";
      const mark = s === "verified" && o.drug ? '<span class="o-mark ok" aria-label="Checked by a pharmacist">✓</span>' : `<span class="o-mark ${s === "pending" ? "wait" : "off"}" aria-hidden="true"></span>`;
      return `<li class="o-row ${s}">${mark}<span class="o-name">${name} <span class="o-dose">${esc(o.doseText)}</span></span>${tag}</li>`;
    })
    .join("");
  const checked = orders.filter((o) => o.drug && orderState(o) === "verified").length;
  if (checked) el.orders.innerHTML += `<li class="o-row o-sum"><span class="o-mark ok" aria-hidden="true">✓</span><span class="o-name">${checked} checked order${checked === 1 ? "" : "s"}</span></li>`;
}

// ---------------------------------------------------------------- picker body

function currentSearch(): SearchOutcome {
  return overrideSearch(state.query, state.patient, state.system, catalog);
}

function rowHtml(r: ResultRow, i: number): string {
  const tags: string[] = [];
  let cls = "row";
  if (state.system === "pickcheck") {
    if (r.group === "intended" || r.group === "ordered") {
      cls += " ordered";
      tags.push('<span class="tag tag-ordered">On orders</span>');
    } else if (r.group === "locked") {
      cls += " locked";
      tags.push(`<span class="tag tag-high">${ICON_LOCK}High alert</span>`);
    } else if (r.risk?.level === "caution") {
      tags.push('<span class="tag tag-look">Easy to mix up</span>');
    }
  }
  const selected = state.system === "today" && state.selected === r.name;
  if (selected) cls += " selected";
  const action = selected ? '<span class="row-action" data-action="today-override">Override</span>' : "";
  const why = state.system === "pickcheck" && r.why && r.group !== "locked" && (r.group !== "other" || r.via !== "generic") ? `<span class="row-why">${esc(r.why)}</span>` : "";
  const name = state.system === "pickcheck" ? nameHtml(r.name, r.brand) : esc(r.display);
  return `<div class="${cls}" role="button" tabindex="0" data-name="${esc(r.name)}" style="animation-delay:${Math.min(i, 12) * 22}ms">
    <span class="row-main"><span class="row-name">${name}</span>${why}</span>
    ${tags.length ? `<span class="tags">${tags.join("")}</span>` : ""}${action}
  </div>`;
}

function emptyHtml(text: string, sub = "") {
  return `<div class="empty">${ICON_SEARCH}${esc(text)}${sub ? `<span class="empty-sub">${esc(sub)}</span>` : ""}</div>`;
}

function profileHtml(): string {
  const out = profileSearch(state.query, state.patient, state.system, catalog);
  const rows = out.rows
    .map((o, i) => {
      const name = state.system === "pickcheck" ? nameHtml(o.drug!, o.brand ?? null) : esc(o.drug!);
      return `<div class="row" role="button" tabindex="0" data-order="${esc(o.id)}" style="animation-delay:${Math.min(i, 12) * 22}ms">
        <span class="row-main"><span class="row-name">${name}</span><span class="row-why">${esc(o.doseText)}</span></span>
      </div>`;
    })
    .join("");
  let hint = "";
  if (out.hint) {
    hint = `<div class="intent wait"><span class="intent-icon" aria-hidden="true">!</span><div class="intent-text"><strong>${esc(out.hint)}</strong><span>Ask pharmacy to check it. If it cannot wait, use Override.</span></div><button type="button" class="btn btn-quiet" data-action="go-override">Override</button></div>`;
  }
  if (!rows && !hint) {
    return state.query.trim() ? emptyHtml("No match in this patient's list", "Profile shows only orders a pharmacist has checked.") : emptyHtml("No checked orders yet");
  }
  return hint + rows;
}

function overrideHtml(): string {
  const q = state.query.trim();
  if (!q) {
    if (state.system === "pickcheck") {
      const waiting = pendingList(state.patient);
      if (waiting.length) {
        return `<p class="section">On the orders, waiting for pharmacy</p>${waiting
          .map(
            (o, i) => `<div class="row ordered" role="button" tabindex="0" data-name="${esc(o.drug!)}" style="animation-delay:${i * 22}ms">
          <span class="row-main"><span class="row-name">${nameHtml(o.drug!, o.brand ?? null)}</span><span class="row-why">${esc(o.doseText)}</span></span>
          <span class="tags"><span class="tag tag-ordered">On orders</span></span></div>`,
          )
          .join("")}<p class="section quiet">Or type the first letters of any drug</p>`;
      }
    }
    return emptyHtml("Type the first letters");
  }
  const out = currentSearch();
  if (state.system === "today") {
    if (out.rows.length === 0) return emptyHtml("No match");
    return out.rows.map(rowHtml).join("");
  }
  const best = out.intent?.best ?? null;
  let html = "";
  if (best && out.intent) {
    const why = explainIntent(out.intent, catalog) ?? "";
    const label = catalog.label(best.drug, best.brand ?? best.order.brand ?? undefined);
    const state2 = orderState(best.order);
    const line = state2 === "pending" ? "On this patient's orders, waiting for pharmacist review." : state2 === "on-hold" ? "On this patient's orders, but on hold." : "On this patient's orders.";
    html += `<div class="intent" data-name="${esc(best.drug)}">
      <span class="intent-icon" aria-hidden="true">?</span>
      <div class="intent-text"><strong>Did you mean ${esc(label)}?</strong><span>${esc(line)}</span><span class="intent-why">${esc(why)}</span></div>
      <button type="button" class="btn btn-safe" data-action="pick" data-name="${esc(best.drug)}">Pull</button>
    </div>`;
  }
  const rest = out.rows.filter((r) => r.name !== best?.drug);
  const open = rest.filter((r) => r.group !== "locked");
  const locked = rest.filter((r) => r.group === "locked");
  const OPEN_MAX = 5;
  const LOCK_MAX = 3;
  const openShown = state.showAllOther ? open : open.slice(0, OPEN_MAX);
  const lockedShown = state.showAllLocked ? locked : locked.slice(0, LOCK_MAX);
  if (!best && rest.length === 0) return emptyHtml("No match");
  html += openShown.map(rowHtml).join("");
  if (open.length > openShown.length) html += `<button type="button" class="more" data-action="more-other">Show ${open.length - openShown.length} more</button>`;
  if (locked.length) {
    html += `<p class="section danger">${ICON_LOCK}High alert, no order</p>` + lockedShown.map((r, i) => rowHtml(r, i + openShown.length)).join("");
    if (locked.length > lockedShown.length) html += `<button type="button" class="more" data-action="more-locked">Show ${locked.length - lockedShown.length} more</button>`;
  }
  return html;
}

function reasonsHtml(s: Stop): string {
  return `<ul class="reasons">${s.reasons
    .map((r) => {
      const cls = r.code === "high_alert" ? "high" : r.code === "lookalike" || r.code === "confusable" || r.code === "same_letters" ? "look" : "";
      const mark = r.code === "high_alert" ? "!" : cls === "look" ? "Aa" : r.code === "class" ? "≠" : "×";
      return `<li class="${cls}"><span class="dot" aria-hidden="true">${mark}</span><span>${esc(r.text)}</span></li>`;
    })
    .join("")}</ul>`;
}

function insteadButton(s: Stop): string {
  if (!s.intended) return "";
  return `<button type="button" class="btn btn-safe" data-action="pull-instead">Pull ${esc(catalog.label(s.intended.drug, s.intended.brand))} instead</button>`;
}

function stopHtml(): string {
  const s = state.stop!;
  const h = state.hard;
  const drug = esc(catalog.displayName(s.drug));
  const head = (title: string, sub: string) =>
    `<div class="stop-head">${ICON_STOP}<div><h2 id="stop-title">${title}</h2><p class="stop-sub">${sub}</p></div></div>`;

  // Soft stop: no order, not high alert. One stated reason opens it, and it is logged.
  if (!s.hard) {
    const picking = state.softReason !== null;
    return `<div class="stop" role="alertdialog" aria-labelledby="stop-title">
      ${head("Stop", "This is not on the orders.")}
      ${reasonsHtml(s)}
      ${
        picking
          ? `<p class="step-q">Why is ${drug} needed?</p><div class="choices">${SOFT_REASONS.map((r) => `<button type="button" class="choice" data-action="soft-open" data-id="${r.id}">${esc(r.text)}</button>`).join("")}</div>
             <div class="stop-actions"><button type="button" class="btn btn-quiet" data-action="soft-back">Back</button></div>`
          : `<div class="stop-actions">${insteadButton(s)}<button type="button" class="btn btn-quiet" data-action="soft-start">Override</button><button type="button" class="btn btn-quiet" data-action="close-stop">Back</button></div>`
      }
    </div>`;
  }

  // Hard stop: high alert with no order. Reason, second person, then the drawer.
  const step = h?.name ?? "locked";
  const dots = (n: number) =>
    `<ol class="steps" aria-label="Steps">${["Why", "Second person", "Open"].map((t, i) => `<li class="${i < n ? "past" : i === n ? "now" : ""}"><span>${i + 1}</span>${t}</li>`).join("")}</ol>`;
  const err = state.hardError ? `<p class="ov-error">${esc(state.hardError)}</p>` : "";
  let inner = "";
  if (step === "locked") {
    inner = `${head("Stop", "The drawer is locked.")}${reasonsHtml(s)}
      <div class="stop-actions">${insteadButton(s)}<button type="button" class="btn btn-quiet" data-action="hard" data-event="CONTINUE">I still need ${drug}</button>${s.intended ? "" : '<button type="button" class="btn btn-quiet" data-action="hard" data-event="CANCEL">Back</button>'}</div>`;
  } else if (step === "indication") {
    inner = `${head("Locked", `Why is ${drug} needed?`)}${dots(0)}
      <div class="choices">${s.indications.map((i) => `<button type="button" class="choice${i.id === "none" ? " none" : ""}" data-action="hard" data-event="CHOOSE" data-id="${i.id}">${esc(i.text)}</button>`).join("")}</div>
      <div class="stop-actions"><button type="button" class="btn btn-quiet" data-action="hard" data-event="BACK">Back</button></div>`;
  } else if (step === "witness") {
    inner = `${head("Locked", "A second person must sign.")}${dots(1)}
      <p class="chosen">${esc(h!.indication!.text)}</p>
      <form class="witness" data-form="witness"><input id="witness" type="text" maxlength="3" placeholder="Initials" aria-label="Second person's initials" autocomplete="off" /><button type="submit" class="btn btn-quiet">Sign</button></form>${err}
      <div class="stop-actions"><button type="button" class="btn btn-quiet" data-action="hard" data-event="BACK">Back</button></div>`;
  } else if (step === "ready") {
    inner = `${head("Locked", "Ready to open. This will be logged.")}${dots(2)}
      <p class="chosen">${esc(h!.indication!.text)}</p><p class="chosen">Second person: ${esc(h!.witness!)}</p>
      <div class="stop-actions"><button type="button" class="btn btn-danger" data-action="hard" data-event="CONFIRM">Open drawer for ${drug}</button><button type="button" class="btn btn-quiet" data-action="hard" data-event="BACK">Back</button></div>`;
  } else {
    // cancelled
    const why = h?.cancelWhy === "timeout" ? "Time ran out." : h?.cancelWhy === "no_indication" ? "No reason fits." : "Closed.";
    inner = `${head("Drawer stays locked", `${why} ${cap(catalog.displayName(s.drug))} was not pulled.`)}
      <div class="stop-actions">${insteadButton(s)}<button type="button" class="btn btn-quiet" data-action="close-stop">Back to search</button></div>`;
  }
  return `<div class="stop hard" role="alertdialog" aria-labelledby="stop-title">${inner}</div>`;
}

function doneHtml(): string {
  const p = state.pull!;
  const scan = p.canScan && state.system === "pickcheck" ? '<button type="button" class="btn btn-safe" data-action="scan-open">Scan the vial</button>' : "";
  return `<div class="done ${p.kind}">
    <div class="done-head"><span class="done-icon" aria-hidden="true">${p.kind === "ok" ? "✓" : "!"}</span><div><h2>Drawer open</h2><p>${state.system === "today" ? esc(p.name) : nameHtml(p.name, undefined)}</p></div></div>
    ${p.lines.length ? `<ul class="done-lines">${p.lines.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>` : ""}
    <div class="stop-actions">${scan}<button type="button" class="btn btn-quiet" data-action="reset">Done</button></div>
  </div>`;
}

function scanHtml(): string {
  const v = state.scan;
  let result = "";
  if (state.scanBusy) result = '<div class="scan-result busy">Reading the barcode</div>';
  else if (state.scanError) result = `<div class="scan-result bad"><strong>${esc(state.scanError)}</strong></div>`;
  else if (v) {
    if (v.kind === "match") {
      const doseCls = v.dose.kind === "ok" ? "" : v.dose.kind === "refuse" ? "note" : "warn";
      result = `<div class="scan-result good"><strong>${esc(v.headline)}</strong>${v.lines.map((l) => `<span>${esc(l)}</span>`).join("")}
        <span class="dose ${doseCls}">${v.dose.kind === "ok" ? "Dose fits: " : v.dose.kind === "refuse" ? "" : "Check the dose: "}${esc(v.dose.text)}</span></div>`;
    } else if (v.kind === "mismatch") {
      result = `<div class="scan-result bad"><strong>${esc(v.headline)}</strong>${v.reasons.map((r) => `<span>${esc(r.text)}</span>`).join("")}<span>NDC ${esc(v.pkg.ndc)}. Do not give it.</span></div>`;
    } else if (v.kind === "expired") {
      result = `<div class="scan-result bad"><strong>${esc(v.headline)}</strong><span>Do not give it.</span></div>`;
    } else if (v.kind === "unknown") {
      result = `<div class="scan-result note"><strong>${esc(v.headline)}</strong>${v.lines.map((l) => `<span>${esc(l)}</span>`).join("")}</div>`;
    } else if (v.kind === "unclear") {
      result = `<div class="scan-result note"><strong>${esc(v.headline)}</strong><span>${esc(v.packages.map((p) => p.ndc).join(", "))}</span></div>`;
    } else {
      result = `<div class="scan-result bad"><strong>${esc(v.headline)}</strong><span>${esc(v.error)}</span></div>`;
    }
  }
  const expected = scanExpected();
  const items = testBarcodes.items.slice(0, 4);
  return `<div class="scan">
    <div class="scan-head"><div><h2>Scan the vial</h2><p>${expected ? `Checking against ${esc(catalog.label(expected))}` : "Checking against this patient's orders"}</p></div><button type="button" class="icon-btn" data-action="scan-close" aria-label="Close scan">×</button></div>
    <div class="scan-drop${state.cameraOn ? " live" : ""}" id="drop">
      <video id="video" muted ${state.cameraOn ? "" : "hidden"}></video>
      ${state.scanPreview && !state.cameraOn ? `<img src="${esc(state.scanPreview)}" alt="Scanned barcode" />` : ""}
      ${!state.scanPreview && !state.cameraOn ? '<span class="drop-hint">Drop a barcode image here</span>' : ""}
    </div>
    <div class="scan-actions">
      <button type="button" class="btn btn-quiet" data-action="camera">${state.cameraOn ? "Stop camera" : "Use camera"}</button>
      <label class="btn btn-quiet file">Choose image<input type="file" id="file" accept="image/*" hidden /></label>
    </div>
    <div class="scan-tests"><span>Test vials</span>${items.map((it) => `<button type="button" class="chip" data-action="test-vial" data-id="${esc(it.id)}">${esc(it.label)}</button>`).join("")}<a class="chip link" href="${import.meta.env.BASE_URL}test-barcodes.html" target="_blank" rel="noopener">Print sheet</a></div>
    ${result}
  </div>`;
}

let lastList = "";
function renderBody() {
  let html: string;
  let key: string;
  if (state.scanOpen) {
    html = scanHtml();
    key = "scan";
  } else if (state.stop) {
    html = stopHtml();
    key = `stop:${state.hard?.name ?? "soft"}:${state.softReason}`;
  } else if (state.pull) {
    html = doneHtml();
    key = "done";
  } else {
    html = state.mode === "profile" ? profileHtml() : overrideHtml();
    key = `${state.system}|${state.mode}|${state.query}|${state.showAllOther}|${state.showAllLocked}|${state.patient.id}`;
  }
  // Rows slide in when the list changes, not on every redraw.
  el.body.classList.toggle("still", key === lastList);
  el.body.classList.toggle("list", !state.scanOpen && !state.stop && !state.pull);
  lastList = key;
  el.body.innerHTML = html;
  if (state.hard?.name === "witness" && !document.body.classList.contains("is-demo")) $<HTMLInputElement>("#witness")?.focus();
}

function renderPull() {
  const p = state.pull;
  el.drawer.className = "drawer d3 target" + (p ? ` open ${p.kind}` : "") + (state.stop?.hard && state.hard?.name !== "cancelled" ? " locked" : "");
  el.lock.hidden = !(state.stop?.hard && !p);
  el.pull.classList.toggle("show", p !== null);
  el.banner.hidden = p === null;
  if (!p) return;
  el.trayLabel.textContent = catalog.displayName(p.name);
  el.banner.className = `banner ${p.kind}`;
  el.banner.querySelector(".banner-icon")!.textContent = p.kind === "ok" ? "✓" : "!";
  el.banner.querySelector(".banner-title")!.textContent = p.title;
  el.banner.querySelector(".banner-sub")!.textContent = p.sub;
}

function renderLog() {
  el.logCount.textContent = String(audit.events.length);
  if (el.log.hidden) return;
  el.logList.innerHTML = [...audit.events]
    .reverse()
    .map((e) => {
      const tone = e.outcome === "0" ? "" : e.outcome === "8" ? "bad" : "warn";
      return `<li class="${tone}"><span class="log-time">${new Date(e.recorded).toLocaleTimeString("en-US", { hour12: false })}</span><span class="log-kind">${esc(e.subtype[0].display)}</span><span class="log-text">${esc(e.outcomeDesc)}</span></li>`;
    })
    .join("") || '<li class="none">Nothing yet.</li>';
}

function render() {
  el.system.dataset.mode = state.system;
  for (const b of el.systemBtns) b.setAttribute("aria-checked", String(b.dataset.system === state.system));
  for (const t of el.tabs) t.setAttribute("aria-selected", String(t.dataset.mode === state.mode));
  el.tabNote.textContent =
    state.mode === "profile" ? "Checked orders only" : state.system === "today" ? "All drugs. No check." : "All drugs. Guarded.";
  el.scanOpen.hidden = state.system !== "pickcheck";
  el.search.hidden = state.scanOpen || state.stop !== null || state.pull !== null;
  el.q.placeholder = state.mode === "profile" ? "Search this patient's list" : "Search drug";
  renderPatient();
  renderBody();
  renderPull();
  renderLog();
}

// ---------------------------------------------------------------- actions

const modeText = () => `${state.mode}, ${state.system === "today" ? "today's cabinet" : "PickCheck"}`;
let searchTimer: ReturnType<typeof setTimeout> | undefined;
let lastLogged = "";
function logSearch() {
  const q = state.query.trim();
  const key = `${state.patient.id}|${state.mode}|${state.system}|${q}`;
  if (!q || key === lastLogged) return;
  lastLogged = key;
  const out = state.mode === "override" ? currentSearch() : null;
  const best = out?.intent?.best;
  audit.record({
    kind: "search",
    text: best ? `Typed "${q}". Suggested ${catalog.label(best.drug, best.brand)}.` : `Typed "${q}".`,
    patientId: state.patient.id,
    typed: q,
    mode: modeText(),
    drug: best?.drug ?? null,
    detail: out ? { results: out.rows.length + out.more } : undefined,
  });
}

let hardTimer: ReturnType<typeof setTimeout> | undefined;
function armHardTimer() {
  clearTimeout(hardTimer);
  if (state.hard && state.hard.name !== "open" && state.hard.name !== "cancelled" && !document.body.classList.contains("is-demo")) {
    hardTimer = setTimeout(() => app.hardEvent({ type: "TIMEOUT" }), HARD_STOP_TIMEOUT_SECONDS * 1000);
  }
}

function clearFlow() {
  state.selected = null;
  state.stop = null;
  state.hard = null;
  state.hardError = "";
  state.softReason = null;
  state.pull = null;
  state.showAllOther = false;
  state.showAllLocked = false;
  clearTimeout(hardTimer);
}

/** Forms a route can be given in, to pick real products for the dose hint. */
function formsFor(route: string | undefined, products: Product[]): Product[] {
  if (!route) return products;
  const inj = /^(injection|for injection)/;
  if (["IV", "IM", "subcut"].includes(route)) return products.filter((p) => inj.test(p.form));
  if (route === "oral") return products.filter((p) => /^(tablet|capsule|solution|syrup|suspension|elixir|liquid)/.test(p.form));
  return products;
}

function doseLines(order: MedOrder): string[] {
  const lines = [`Order: ${order.doseText || "no dose given"}.`];
  if (!strengths || !order.drug) return lines;
  const products = formsFor(order.route, strengths.for(order.drug));
  if (!order.dose) return lines;
  const fit = bestFit(order.dose, products);
  if (fit) lines.push(`Best fit: ${strengthLabel(fit.product.strength)} ${fit.product.form.split(",")[0]}. ${fit.result.text}`);
  else if (products.length) lines.push("The dose was not checked: the units cannot be compared.");
  return lines;
}

function stopScan() {
  camera?.stop();
  camera = null;
  state.cameraOn = false;
}
let camera: CameraSession | null = null;

function scanExpected(): string | null {
  if (state.pull && state.pull.kind === "ok") return state.pull.name;
  return state.expected;
}

async function runScanText(text: string) {
  const index = await loadPackages();
  const v = checkScan(text, { index, catalog, patient: state.patient, expected: scanExpected() });
  state.scan = v;
  state.scanBusy = false;
  state.scanError = "";
  if (v.kind === "match") {
    audit.record({ kind: "scan-match", text: `Scanned NDC ${v.pkg.ndc}: ${v.pkg.generic}. Matches the order.`, patientId: state.patient.id, orderId: v.order.id, drug: v.pkg.generic, detail: { ndc: v.pkg.ndc, lot: v.read.lot, expiry: v.read.expiry } });
    if (v.dose.kind === "flag" || v.dose.kind === "caution") audit.record({ kind: "dose-flag", text: v.dose.text, patientId: state.patient.id, orderId: v.order.id, drug: v.pkg.generic, detail: { code: v.dose.code, strength: v.pkg.strength } });
  } else if (v.kind === "mismatch") {
    audit.record({ kind: "scan-mismatch", text: v.headline, patientId: state.patient.id, drug: v.pkg.generic, detail: { ndc: v.pkg.ndc, expected: v.expected } });
  } else if (v.kind === "expired") {
    audit.record({ kind: "scan-mismatch", text: v.headline, patientId: state.patient.id, drug: v.pkg.generic, detail: { ndc: v.pkg.ndc } });
  } else {
    audit.record({ kind: "scan-unreadable", text: v.kind === "invalid" ? v.error : v.headline, patientId: state.patient.id });
  }
  render();
}

async function scanBlob(blob: Blob) {
  stopScan();
  state.scanBusy = true;
  state.scan = null;
  state.scanError = "";
  if (state.scanPreview?.startsWith("blob:")) URL.revokeObjectURL(state.scanPreview);
  state.scanPreview = URL.createObjectURL(blob);
  render();
  try {
    const found = await decode(blob);
    if (!found) {
      state.scanBusy = false;
      state.scanError = "No barcode found in this image.";
      audit.record({ kind: "scan-unreadable", text: "No barcode found in the image.", patientId: state.patient.id });
      render();
      return;
    }
    await runScanText(found.text);
  } catch {
    state.scanBusy = false;
    state.scanError = "This image could not be read.";
    render();
  }
}

// Used by both the page and the demo script.
export const app = {
  el,
  state,
  audit,
  setSystem(system: System) {
    state.system = system;
    state.query = "";
    el.q.value = "";
    state.scanOpen = false;
    state.scan = null;
    state.expected = null;
    stopScan();
    clearFlow();
    render();
  },
  setMode(mode: CabinetMode) {
    state.mode = mode;
    state.query = "";
    el.q.value = "";
    state.scanOpen = false;
    stopScan();
    clearFlow();
    render();
  },
  setPatient(p: PatientRecord) {
    state.patient = p;
    state.query = "";
    el.q.value = "";
    state.scanOpen = false;
    state.scan = null;
    state.expected = null;
    stopScan();
    clearFlow();
    audit.record({ kind: "patient-opened", text: `Opened ${p.name}. ${p.orders.length} orders read from FHIR.`, patientId: p.id });
    render();
  },
  setQuery(q: string) {
    state.query = q;
    clearFlow();
    if (el.q.value !== q) el.q.value = q;
    if (state.system === "pickcheck" && state.mode === "override") {
      const best = currentSearch().intent?.best;
      if (best) state.expected = best.drug;
    }
    clearTimeout(searchTimer);
    searchTimer = setTimeout(logSearch, 700);
    render();
  },
  /** Pull an order from the profile list. */
  pickOrder(orderId: string) {
    const o = state.patient.orders.find((x) => x.id === orderId);
    if (!o?.drug) return;
    logSearch();
    audit.record({ kind: "profile-pull", text: `Pulled ${o.drug} from the profile.`, patientId: state.patient.id, orderId: o.id, drug: o.drug, mode: modeText() });
    state.pull = {
      name: o.drug,
      kind: "ok",
      title: "Matches the order",
      sub: `${orderLabel(o)} ${o.doseText}`,
      lines: state.system === "pickcheck" ? doseLines(o) : [`Order: ${o.doseText}.`],
      canScan: true,
    };
    state.expected = o.drug;
    render();
  },
  /** Pick a drug in override. */
  pick(name: string) {
    if (state.pull) return;
    if (state.system === "today") {
      state.selected = name;
      render();
      return;
    }
    logSearch();
    const d = evaluatePick(name, state.patient, catalog, { typed: state.query });
    if (d.kind === "open") {
      audit.record({
        kind: d.notChecked ? "pull-not-checked" : "pull",
        text: d.notChecked ? `Pulled ${d.drug} in override. The order is waiting for pharmacist review.` : `Pulled ${d.drug} in override. It matches a checked order.`,
        patientId: state.patient.id,
        orderId: d.order.id,
        drug: d.drug,
        typed: state.query,
        mode: modeText(),
      });
      state.stop = null;
      state.hard = null;
      state.expected = d.drug;
      state.pull = {
        name: d.drug,
        kind: "ok",
        title: "Matches the order",
        sub: `${orderLabel(d.order)} ${d.order.doseText}`,
        lines: [...doseLines(d.order), ...(d.notChecked ? ["Not yet checked by a pharmacist. Logged."] : [])],
        canScan: true,
      };
      render();
      return;
    }
    state.stop = d;
    state.softReason = null;
    state.hardError = "";
    if (d.intended) state.expected = d.intended.drug;
    if (d.hard) {
      state.hard = startHardStop({ drug: d.drug, highAlertId: d.highAlert!.id, user: USER.initials });
      armHardTimer();
    } else state.hard = null;
    audit.record({
      kind: d.hard ? "hard-stop" : "stop",
      text: `${d.hard ? "Hard stop" : "Stop"} on ${d.drug}. ${d.reasons.map((r) => r.text).join(" ")}`,
      patientId: state.patient.id,
      drug: d.drug,
      typed: state.query,
      mode: modeText(),
      detail: { reasons: d.reasons.map((r) => r.code).join(" "), intended: d.intended?.drug },
    });
    render();
  },
  /** Today's cabinet: the override opens the drawer, no questions asked. */
  todayOverride() {
    const name = state.selected;
    if (!name) return;
    logSearch();
    const on = isOnActiveOrders(name, state.patient, catalog);
    audit.record({ kind: "pull-no-check", text: `Pulled ${name} in override. No check was made.`, patientId: state.patient.id, drug: name, typed: state.query, mode: modeText(), outcome: on ? "0" : "8" });
    state.selected = null;
    state.pull = on
      ? { name, kind: "ok", title: "On the orders", sub: `${name} pulled`, lines: ["No check was made. It happened to be right."], canScan: false }
      : { name, kind: "wrong", title: "Wrong drug", sub: `${name} is not on this patient's orders`, lines: ["No check was made. Nothing warned the nurse."], canScan: false };
    render();
  },
  pullInstead() {
    const s = state.stop;
    if (!s?.intended) return;
    if (state.hard && state.hard.name !== "open" && state.hard.name !== "cancelled") state.hard = transition(state.hard, { type: "TAKE_INTENDED" }).state;
    audit.record({ kind: "took-intended", text: `Left ${s.drug}. Pulled ${s.intended.drug} instead.`, patientId: state.patient.id, orderId: s.intended.order.id, drug: s.intended.drug, mode: modeText() });
    const name = s.intended.drug;
    state.stop = null;
    state.hard = null;
    app.pick(name);
  },
  softOpen(reasonId: string) {
    const s = state.stop;
    const reason = SOFT_REASONS.find((r) => r.id === reasonId);
    if (!s || s.hard || !reason) return;
    audit.record({ kind: "override", text: `Override: pulled ${s.drug} with no order.`, patientId: state.patient.id, drug: s.drug, reason: reason.text, mode: modeText() });
    state.stop = null;
    state.pull = { name: s.drug, kind: "override", title: "Override logged", sub: `${s.drug}. The reason is in the log.`, lines: [`Reason: ${reason.text}.`, "Logged."], canScan: true };
    render();
  },
  hardEvent(event: HardStopEvent) {
    const s = state.stop;
    if (!s || !state.hard) return;
    const t = transition(state.hard, event);
    state.hardError = t.error ?? "";
    state.hard = t.state;
    if (t.changed) {
      const h = t.state;
      if (h.name === "open") {
        audit.record({ kind: "hard-stop-override", text: `Hard stop override: drawer opened for ${h.drug}.`, patientId: state.patient.id, drug: h.drug, reason: h.indication?.text, witness: h.witness, mode: modeText() });
        state.stop = null;
        state.hard = null;
        state.pull = { name: h.drug, kind: "override", title: "Override logged", sub: `${h.drug}. Reason and second person are in the log.`, lines: [`Reason: ${h.indication!.text}.`, `Second person: ${h.witness}.`, "Logged."], canScan: true };
      } else if (h.name === "cancelled") {
        audit.record({ kind: "hard-stop-cancelled", text: `Hard stop closed (${h.cancelWhy}). ${h.drug} was not pulled.`, patientId: state.patient.id, drug: h.drug, reason: h.indication?.text, mode: modeText() });
        // Backing out from the first screen goes straight back to the list.
        if (h.cancelWhy === "user") {
          state.stop = null;
          state.hard = null;
        }
      } else {
        audit.record({ kind: "hard-stop-step", text: `Hard stop for ${h.drug}: step "${h.name}".`, patientId: state.patient.id, drug: h.drug, reason: h.indication?.text, witness: h.witness, outcome: "0" });
      }
    }
    armHardTimer();
    render();
  },
  closeStop() {
    if (state.hard && state.hard.name !== "cancelled" && state.hard.name !== "open") {
      app.hardEvent({ type: "CANCEL" });
      return;
    }
    state.stop = null;
    state.hard = null;
    state.softReason = null;
    render();
  },
  openScan() {
    state.scanOpen = true;
    state.scan = null;
    state.scanError = "";
    state.scanPreview = null;
    loadPackages();
    render();
  },
  closeScan() {
    stopScan();
    state.scanOpen = false;
    render();
  },
  /** Scan one of the test vials: fetches its image and decodes it like any other image. */
  async scanTestVial(id: string) {
    const item = testBarcodes.items.find((i) => i.id === id);
    if (!item) return;
    const res = await fetch(`${import.meta.env.BASE_URL}${item.image}`);
    await scanBlob(await res.blob());
  },
  scanBlob,
  reset() {
    state.query = "";
    el.q.value = "";
    state.scanOpen = false;
    stopScan();
    clearFlow();
    render();
  },
  openLog(open: boolean) {
    el.log.hidden = !open;
    el.scrim.hidden = !open && el.patients.hidden;
    renderLog();
  },
  openPatients(open: boolean) {
    el.patients.hidden = !open;
    el.scrim.hidden = !open && el.log.hidden;
    if (open) renderPatientList();
  },
};

function renderPatientList() {
  el.patientList.innerHTML = [...patients, ...state.extraPatients]
    .map((p) => {
      const waiting = pendingList(p).length;
      return `<button type="button" class="p-row${p.id === state.patient.id ? " on" : ""}" data-patient="${esc(p.id)}">
        <span class="p-name">${esc(p.name)}</span>
        <span class="p-line">${esc([p.location, p.age !== null ? `Age ${p.age}` : null, p.visitReason].filter(Boolean).join(" · "))}</span>
        <span class="p-tags">${p.orders.length} orders${waiting ? ` · ${waiting} waiting` : ""}</span>
      </button>`;
    })
    .join("");
}

function showFhirResult(r: ReturnType<typeof parseBundle>) {
  if (!r.ok) {
    el.fhirErrors.hidden = false;
    el.fhirErrors.innerHTML = r.errors.map((e) => `<li>${esc(e)}</li>`).join("");
    return;
  }
  el.fhirErrors.hidden = true;
  state.extraPatients = [...state.extraPatients.filter((p) => p.id !== r.patient.id), r.patient];
  app.setPatient(r.patient);
  app.openPatients(false);
}

function save(name: string, text: string, type: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------------------------------------------------------------- wiring

for (const b of el.systemBtns) b.addEventListener("click", () => app.setSystem(b.dataset.system as System));
for (const t of el.tabs) t.addEventListener("click", () => app.setMode(t.dataset.mode as CabinetMode));
el.q.addEventListener("input", () => app.setQuery(el.q.value));
el.scanOpen.addEventListener("click", () => (state.scanOpen ? app.closeScan() : app.openScan()));

function act(target: HTMLElement) {
  const a = target.closest<HTMLElement>("[data-action]");
  const row = target.closest<HTMLElement>(".row");
  if (a) {
    const id = a.dataset.id ?? "";
    switch (a.dataset.action) {
      case "today-override": return app.todayOverride();
      case "pick": return app.pick(a.dataset.name!);
      case "go-override": {
        const q = state.query;
        app.setMode("override");
        return app.setQuery(q);
      }
      case "more-other": state.showAllOther = true; return render();
      case "more-locked": state.showAllLocked = true; return render();
      case "pull-instead": return app.pullInstead();
      case "soft-start": state.softReason = ""; return render();
      case "soft-back": state.softReason = null; return render();
      case "soft-open": return app.softOpen(id);
      case "close-stop": return app.closeStop();
      case "hard": {
        const type = a.dataset.event as HardStopEvent["type"];
        return app.hardEvent(type === "CHOOSE" ? { type, id } : ({ type } as HardStopEvent));
      }
      case "reset": return app.reset();
      case "scan-open": return app.openScan();
      case "scan-close": return app.closeScan();
      case "test-vial": return void app.scanTestVial(id);
      case "camera": return void toggleCamera();
    }
    return;
  }
  if (row?.dataset.order) return app.pickOrder(row.dataset.order);
  if (row?.dataset.name) return app.pick(row.dataset.name);
}

async function toggleCamera() {
  if (state.cameraOn) {
    stopScan();
    render();
    return;
  }
  state.cameraOn = true;
  state.scan = null;
  state.scanError = "";
  state.scanPreview = null;
  render();
  try {
    camera = await startCamera($<HTMLVideoElement>("#video"), (found) => {
      stopScan();
      state.scanBusy = true;
      render();
      void runScanText(found.text);
    });
  } catch (e) {
    stopScan();
    state.scanError = e instanceof Error && e.name === "NotAllowedError" ? "The camera was not allowed. Choose an image instead." : "The camera could not be opened. Choose an image instead.";
    render();
  }
}

el.body.addEventListener("click", (e) => act(e.target as HTMLElement));
el.body.addEventListener("keydown", (e) => {
  const row = (e.target as HTMLElement).closest<HTMLElement>(".row");
  if (!row || (e.key !== "Enter" && e.key !== " ")) return;
  e.preventDefault();
  if (state.system === "today" && state.selected === row.dataset.name) app.todayOverride();
  else act(row);
});
el.body.addEventListener("submit", (e) => {
  e.preventDefault();
  const form = e.target as HTMLFormElement;
  if (form.dataset.form === "witness") app.hardEvent({ type: "WITNESS", initials: $<HTMLInputElement>("#witness").value });
});
el.body.addEventListener("change", (e) => {
  const input = e.target as HTMLInputElement;
  if (input.id === "file" && input.files?.[0]) void scanBlob(input.files[0]);
});
el.body.addEventListener("dragover", (e) => {
  if (state.scanOpen) e.preventDefault();
});
el.body.addEventListener("drop", (e) => {
  if (!state.scanOpen) return;
  e.preventDefault();
  const file = e.dataTransfer?.files?.[0];
  if (file) void scanBlob(file);
});

$("#log-open").addEventListener("click", () => app.openLog(Boolean(el.log.hidden)));
$("#log-close").addEventListener("click", () => app.openLog(false));
$("#log-json").addEventListener("click", () => save("pickcheck-log.json", audit.toJson(), "application/fhir+json"));
$("#log-csv").addEventListener("click", () => save("pickcheck-log.csv", audit.toCsv(), "text/csv"));
$("#patient-open").addEventListener("click", () => app.openPatients(true));
$("#patients-close").addEventListener("click", () => app.openPatients(false));
el.scrim.addEventListener("click", () => {
  app.openLog(false);
  app.openPatients(false);
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  app.openLog(false);
  app.openPatients(false);
});
el.patientList.addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>("[data-patient]");
  if (!b) return;
  const p = [...patients, ...state.extraPatients].find((x) => x.id === b.dataset.patient);
  if (p) {
    app.setPatient(p);
    app.openPatients(false);
  }
});
$("#fhir-read").addEventListener("click", () => showFhirResult(parseBundle(el.fhirText.value, catalog)));
$("#fhir-load").addEventListener("click", async () => {
  el.fhirErrors.hidden = true;
  showFhirResult(await loadBundleFromUrl(el.fhirUrl.value, catalog, (url, init) => fetch(url, init)));
});

audit.record({ kind: "patient-opened", text: `Opened ${state.patient.name}. ${state.patient.orders.length} orders read from FHIR.`, patientId: state.patient.id });
render();

// Handy for tests and for the demo recorder.
(window as unknown as Record<string, unknown>).__pickcheck = app;

if (new URLSearchParams(location.search).get("demo") === "1") {
  $("#audit-link").hidden = true;
  import("./demo").then((m) => m.runDemo(app));
}
