import { describe, expect, it } from "vitest";
import {
  HARD_STOP_EVENTS,
  HARD_STOP_STATES,
  NONE_OF_THESE,
  SOFT_REASONS,
  cleanInitials,
  drawerOpen,
  indicationsFor,
  isTerminal,
  run,
  startHardStop,
  transition,
  validInitials,
  type HardStopEvent,
  type HardStopName,
  type HardStopState,
} from "../src/core/hardstop";

const start = () => startHardStop({ drug: "vecuronium", highAlertId: "neuromuscular-blockers", user: "RN" });

/** A valid example of each event. */
const EVENT: Record<HardStopEvent["type"], HardStopEvent> = {
  CONTINUE: { type: "CONTINUE" },
  CHOOSE: { type: "CHOOSE", id: "intubation" },
  WITNESS: { type: "WITNESS", initials: "JB" },
  CONFIRM: { type: "CONFIRM" },
  BACK: { type: "BACK" },
  CANCEL: { type: "CANCEL" },
  TAKE_INTENDED: { type: "TAKE_INTENDED" },
  TIMEOUT: { type: "TIMEOUT" },
};

/** The machine in each state, reached the normal way. */
function at(name: HardStopName): HardStopState {
  const path: Record<HardStopName, HardStopEvent[]> = {
    locked: [],
    indication: [EVENT.CONTINUE],
    witness: [EVENT.CONTINUE, EVENT.CHOOSE],
    ready: [EVENT.CONTINUE, EVENT.CHOOSE, EVENT.WITNESS],
    open: [EVENT.CONTINUE, EVENT.CHOOSE, EVENT.WITNESS, EVENT.CONFIRM],
    cancelled: [EVENT.CANCEL],
  };
  const steps = run(start(), path[name]);
  const s = steps.length ? steps[steps.length - 1].state : start();
  expect(s.name).toBe(name);
  return s;
}

// Every state and every event: where it goes. A state name means "moves there";
// null means "refused, stays put".
const TABLE: Record<HardStopName, Record<HardStopEvent["type"], HardStopName | null>> = {
  locked: { CONTINUE: "indication", CHOOSE: null, WITNESS: null, CONFIRM: null, BACK: null, CANCEL: "cancelled", TAKE_INTENDED: "cancelled", TIMEOUT: "cancelled" },
  indication: { CONTINUE: null, CHOOSE: "witness", WITNESS: null, CONFIRM: null, BACK: "locked", CANCEL: "cancelled", TAKE_INTENDED: "cancelled", TIMEOUT: "cancelled" },
  witness: { CONTINUE: null, CHOOSE: null, WITNESS: "ready", CONFIRM: null, BACK: "indication", CANCEL: "cancelled", TAKE_INTENDED: "cancelled", TIMEOUT: "cancelled" },
  ready: { CONTINUE: null, CHOOSE: null, WITNESS: null, CONFIRM: "open", BACK: "witness", CANCEL: "cancelled", TAKE_INTENDED: "cancelled", TIMEOUT: "cancelled" },
  open: { CONTINUE: null, CHOOSE: null, WITNESS: null, CONFIRM: null, BACK: null, CANCEL: null, TAKE_INTENDED: null, TIMEOUT: null },
  cancelled: { CONTINUE: null, CHOOSE: null, WITNESS: null, CONFIRM: null, BACK: null, CANCEL: null, TAKE_INTENDED: null, TIMEOUT: null },
};

describe("hard stop: every state and every event", () => {
  it("the table covers all 6 states and all 8 events", () => {
    expect(Object.keys(TABLE).sort()).toEqual([...HARD_STOP_STATES].sort());
    for (const s of HARD_STOP_STATES) expect(Object.keys(TABLE[s]).sort()).toEqual([...HARD_STOP_EVENTS].sort());
  });

  const cases = HARD_STOP_STATES.flatMap((s) => HARD_STOP_EVENTS.map((e) => [s, e, TABLE[s][e]] as const));
  it.each(cases)("%s + %s -> %s", (stateName, eventType, want) => {
    const before = at(stateName);
    const t = transition(before, EVENT[eventType]);
    if (want === null) {
      expect(t.changed).toBe(false);
      expect(t.state).toBe(before); // the very same object: nothing moved
      expect(t.error).toBeTruthy();
    } else {
      expect(t.changed).toBe(true);
      expect(t.state.name).toBe(want);
      expect(t.error).toBeUndefined();
    }
  });
});

describe("hard stop: the path to an open drawer", () => {
  it("starts locked, with nothing filled in", () => {
    expect(start()).toEqual({ name: "locked", drug: "vecuronium", highAlertId: "neuromuscular-blockers", user: "RN", indication: null, witness: null, cancelWhy: null });
    expect(drawerOpen(start())).toBe(false);
  });

  it("opens after a reason, a second person and a confirm", () => {
    const steps = run(start(), [EVENT.CONTINUE, EVENT.CHOOSE, EVENT.WITNESS, EVENT.CONFIRM]);
    expect(steps.map((s) => s.state.name)).toEqual(["indication", "witness", "ready", "open"]);
    const end = steps[3].state;
    expect(drawerOpen(end)).toBe(true);
    expect(end.indication?.id).toBe("intubation");
    expect(end.witness).toBe("JB");
  });

  it("no single event opens the drawer from locked", () => {
    for (const type of HARD_STOP_EVENTS) expect(drawerOpen(transition(start(), EVENT[type]).state)).toBe(false);
  });

  it("no two events open the drawer from locked", () => {
    for (const a of HARD_STOP_EVENTS) {
      for (const b of HARD_STOP_EVENTS) {
        const end = run(start(), [EVENT[a], EVENT[b]])[1].state;
        expect(drawerOpen(end), `${a} then ${b}`).toBe(false);
      }
    }
  });

  it("no three events open the drawer from locked", () => {
    for (const a of HARD_STOP_EVENTS) for (const b of HARD_STOP_EVENTS) for (const c of HARD_STOP_EVENTS) {
      expect(drawerOpen(run(start(), [EVENT[a], EVENT[b], EVENT[c]])[2].state)).toBe(false);
    }
  });

  it("of all 4096 four-event sequences, exactly one opens the drawer", () => {
    const opened: string[] = [];
    for (const a of HARD_STOP_EVENTS) for (const b of HARD_STOP_EVENTS) for (const c of HARD_STOP_EVENTS) for (const d of HARD_STOP_EVENTS) {
      if (drawerOpen(run(start(), [EVENT[a], EVENT[b], EVENT[c], EVENT[d]])[3].state)) opened.push([a, b, c, d].join(" "));
    }
    expect(opened).toEqual(["CONTINUE CHOOSE WITNESS CONFIRM"]);
  });

  it("random walks: an open drawer always has a real reason and a second person who is not the user", () => {
    // A small fixed random generator, so the test is the same every run.
    let seed = 12345;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const ids = ["intubation", "ventilator", "anesthesia", "none", "bogus", ""];
    const initials = ["JB", "RN", "rn", "x", "ABCD", "j b", "KL", ""];
    let opened = 0;
    for (let walk = 0; walk < 3000; walk++) {
      let s = start();
      for (let i = 0; i < 12; i++) {
        const type = HARD_STOP_EVENTS[Math.floor(rnd() * HARD_STOP_EVENTS.length)];
        const e: HardStopEvent =
          type === "CHOOSE" ? { type, id: ids[Math.floor(rnd() * ids.length)] } : type === "WITNESS" ? { type, initials: initials[Math.floor(rnd() * initials.length)] } : ({ type } as HardStopEvent);
        s = transition(s, e).state;
        if (s.name !== "open") expect(drawerOpen(s)).toBe(false);
      }
      if (s.name === "open") {
        opened++;
        expect(["intubation", "ventilator", "anesthesia"]).toContain(s.indication?.id);
        expect(validInitials(s.witness ?? "")).toBe(true);
        expect(s.witness).not.toBe(s.user);
      }
    }
    expect(opened).toBeGreaterThan(0);
  });
});

describe("hard stop: guards", () => {
  it("'None of these' closes the stop without opening", () => {
    const t = transition(at("indication"), { type: "CHOOSE", id: "none" });
    expect(t.state).toMatchObject({ name: "cancelled", cancelWhy: "no_indication" });
    expect(drawerOpen(t.state)).toBe(false);
  });

  it.each(["bogus", "", "INTUBATION", "severe-pain"])("refuses a reason that is not on this drug's list: %j", (id) => {
    const t = transition(at("indication"), { type: "CHOOSE", id });
    expect(t.changed).toBe(false);
    expect(t.error).toBe("Choose a reason from the list.");
  });

  it.each(["", "J", "ABCD", "J1", "j b", "12", "É"])("refuses the initials %j", (initials) => {
    const t = transition(at("witness"), { type: "WITNESS", initials });
    expect(t.changed).toBe(false);
    expect(t.error).toBe("A second person must type 2 or 3 initials.");
  });

  it.each(["RN", "rn", " rn "])("refuses the user's own initials as the second person: %j", (initials) => {
    const t = transition(at("witness"), { type: "WITNESS", initials });
    expect(t.changed).toBe(false);
    expect(t.error).toBe("The second person must be someone else.");
  });

  it.each([
    ["jb", "JB"],
    [" kl ", "KL"],
    ["ABC", "ABC"],
  ])("accepts %j as %s", (typed, kept) => {
    expect(transition(at("witness"), { type: "WITNESS", initials: typed }).state.witness).toBe(kept);
  });

  it("going back clears what was entered at that step", () => {
    const fromReady = transition(at("ready"), EVENT.BACK).state;
    expect(fromReady).toMatchObject({ name: "witness", witness: null });
    expect(fromReady.indication?.id).toBe("intubation");
    const fromWitness = transition(at("witness"), EVENT.BACK).state;
    expect(fromWitness).toMatchObject({ name: "indication", indication: null });
  });

  it("after going back, the steps must be done again", () => {
    const s = run(start(), [EVENT.CONTINUE, EVENT.CHOOSE, EVENT.WITNESS, EVENT.BACK, EVENT.CONFIRM]);
    expect(s[4].changed).toBe(false);
    expect(s[4].state.name).toBe("witness");
  });

  it.each([
    ["CANCEL", "user"],
    ["TAKE_INTENDED", "took_intended"],
    ["TIMEOUT", "timeout"],
  ] as const)("%s from any open step records why: %s", (type, why) => {
    for (const name of ["locked", "indication", "witness", "ready"] as const) {
      const t = transition(at(name), EVENT[type]);
      expect(t.state).toMatchObject({ name: "cancelled", cancelWhy: why });
    }
  });

  it("a closed stop cannot be reopened", () => {
    const closed = at("cancelled");
    const again = run(closed, [EVENT.CONTINUE, EVENT.CHOOSE, EVENT.WITNESS, EVENT.CONFIRM]);
    expect(again.every((t) => !t.changed)).toBe(true);
    expect(drawerOpen(again[3].state)).toBe(false);
    expect(again[0].error).toContain("start over");
  });

  it("transition never changes the state it was given", () => {
    const s = at("witness");
    const copy = structuredClone(s);
    transition(s, EVENT.WITNESS);
    transition(s, EVENT.BACK);
    transition(s, EVENT.CANCEL);
    expect(s).toEqual(copy);
  });

  it("terminal states are open and cancelled only", () => {
    expect(HARD_STOP_STATES.filter((n) => isTerminal(at(n)))).toEqual(["open", "cancelled"]);
  });
});

describe("indications", () => {
  it("paralytics ask about the airway", () => {
    expect(indicationsFor("neuromuscular-blockers").map((i) => i.id)).toEqual(["intubation", "ventilator", "anesthesia", "none"]);
  });

  it.each(["neuromuscular-blockers", "opioids", "insulin", "anticoagulants", "chemotherapy", "something-new"])("the list for %s ends with 'None of these' and is short", (id) => {
    const list = indicationsFor(id);
    expect(list[list.length - 1]).toEqual(NONE_OF_THESE);
    expect(list.length).toBeLessThanOrEqual(5);
    expect(new Set(list.map((i) => i.id)).size).toBe(list.length);
  });

  it("a class with no list of its own gets the default one", () => {
    expect(indicationsFor("anticoagulants")).toEqual(indicationsFor("made-up-class"));
  });

  it("the reason is checked against the list for that drug's class", () => {
    const opioid = transition(startHardStop({ drug: "morphine", highAlertId: "opioids", user: "RN" }), EVENT.CONTINUE).state;
    expect(transition(opioid, { type: "CHOOSE", id: "intubation" }).changed).toBe(false);
    expect(transition(opioid, { type: "CHOOSE", id: "severe-pain" }).state.name).toBe("witness");
  });

  it("soft stop reasons are a short list too", () => {
    expect(SOFT_REASONS.length).toBe(3);
  });

  it("initials are cleaned the same way everywhere", () => {
    expect(cleanInitials(" jb ")).toBe("JB");
    expect(validInitials("jb")).toBe(true);
    expect(validInitials("j")).toBe(false);
  });
});
