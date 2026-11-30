import { describe, expect, it } from "vitest";

import type { BuildFlightRow, BuildScheduleResponse } from "@/lib/api/schedule-builder";

import { applyItems, changedFlightIds, hours, hourSpan, lanes, minuteOf, place, sameSet, scenarios } from "./builder";

const ZONE = "America/Anchorage";
const DAY = "2026-12-01";

function row(id: string, departs: string, arrives: string, over: Partial<BuildFlightRow> = {}): BuildFlightRow {
  return {
    flight_id: id,
    flight_number: id.toUpperCase(),
    route: "PABE → PAKN",
    departs_at: departs,
    arrives_at: arrives,
    block_minutes: 60,
    kind: "passengers",
    current_pic: null,
    proposed_pic: { id: "u-ann", full_name: "Ann Pilot", email: "ann@t.local" },
    current_aircraft: { id: "ac-1", tail_number: "N100PA", airframe_type: "c207" },
    proposed_aircraft: { id: "ac-1", tail_number: "N100PA", airframe_type: "c207" },
    outcome: "assigned",
    reason: null,
    ...over,
  };
}

describe("the builder's timeline", () => {
  it("reads a time on the company's clock, past midnight running on", () => {
    // 10:30 AKST is 19:30Z; 00:30 the next morning is 09:30Z.
    expect(minuteOf("2026-12-01T19:30:00Z", ZONE, DAY)).toBe(10 * 60 + 30);
    expect(minuteOf("2026-12-02T09:30:00Z", ZONE, DAY)).toBe(24 * 60 + 30);
  });

  it("spans 06:00 to 20:00, widened to every flight", () => {
    expect(hourSpan([], ZONE, DAY)).toEqual([6, 20]);
    const early = row("a", "2026-12-01T14:15:00Z", "2026-12-01T15:00:00Z"); // 05:15 to 06:00
    const late = row("b", "2026-12-02T06:00:00Z", "2026-12-02T07:10:00Z"); // 21:00 to 22:10
    expect(hourSpan([early, late], ZONE, DAY)).toEqual([5, 23]);
  });

  it("places a flight as a share of the span", () => {
    const flight = row("a", "2026-12-01T17:00:00Z", "2026-12-01T19:00:00Z"); // 08:00 to 10:00
    expect(place(flight, ZONE, DAY, [6, 22])).toEqual({ left: 12.5, width: 12.5 });
  });

  it("stacks overlapping uncovered flights and reuses a line once it's free", () => {
    const a = row("a", "2026-12-01T17:00:00Z", "2026-12-01T19:00:00Z");
    const b = row("b", "2026-12-01T18:00:00Z", "2026-12-01T20:00:00Z");
    const c = row("c", "2026-12-01T19:00:00Z", "2026-12-01T20:00:00Z");
    expect(lanes([c, b, a], ZONE, DAY).map(({ flight, lane }) => [flight.flight_id, lane])).toEqual([
      ["a", 0],
      ["b", 1],
      ["c", 0],
    ]);
  });
});

describe("what applying sends", () => {
  const rows = [
    row("new", "2026-12-01T17:00:00Z", "2026-12-01T18:00:00Z"),
    row("changed", "2026-12-01T18:00:00Z", "2026-12-01T19:00:00Z", { outcome: "changed" }),
    row("kept", "2026-12-01T19:00:00Z", "2026-12-01T20:00:00Z", { outcome: "kept" }),
    row("gone", "2026-12-01T20:00:00Z", "2026-12-01T21:00:00Z", { outcome: "uncovered", proposed_pic: null, proposed_aircraft: null }),
  ];

  it("ticks the flights the proposal changes", () => {
    expect(changedFlightIds({ flights: rows } as BuildScheduleResponse)).toEqual(["new", "changed"]);
  });

  it("sends each ticked change's PIC and aircraft, and nothing kept or uncovered", () => {
    expect(applyItems(rows, new Set(["new", "kept", "gone"]))).toEqual([
      { flight_id: "new", pic_user_id: "u-ann", aircraft_id: "ac-1" },
    ]);
    expect(applyItems(rows, new Set(["new", "changed"]))).toHaveLength(2);
  });

  it("says hours to a tenth", () => {
    expect(hours(135)).toBe("2.3 h");
  });
});

describe("the quick scenarios", () => {
  function day(): BuildScheduleResponse {
    const pilot = (id: string, minutes: number, available = true) => ({
      pilot: { id, full_name: id.toUpperCase(), email: `${id}@t.local` },
      available,
      start_at: "PABE",
      minutes,
      flights: minutes ? 1 : 0,
      minutes_left: 480,
      note: null,
    });
    const tail = (id: string, type: string, flights: number) => ({
      aircraft: { id, tail_number: id.toUpperCase(), airframe_type: type },
      available: true,
      start_at: "PABE",
      flights,
      note: null,
    });
    return {
      pilots: [pilot("ann", 180), pilot("bo", 240), pilot("cy", 180), pilot("di", 0), pilot("ed", 300, false)],
      aircraft: [tail("n301", "c207", 4), tail("n91", "caravan", 2), tail("n92", "caravan", 3)],
    } as unknown as BuildScheduleResponse;
  }

  it("takes out the busiest pilots and the busiest Caravan, the same each time", () => {
    expect(scenarios(day()).map((s) => [s.key, s.label, s.pilots, s.aircraft])).toEqual([
      ["normal", "Normal day", [], []],
      ["sick", "One pilot calls in sick", ["bo"], []],
      ["down", "Caravan down for maintenance", [], ["n92"]],
      ["bad", "Bad day: 2 sick + Caravan down", ["bo", "ann"], ["n92"]],
      ["worst", "Worst case: 3 sick + Caravan down", ["bo", "ann", "cy"], ["n92"]],
    ]);
  });

  it("names the aircraft when the day has no Caravan flying", () => {
    const noCaravans = day();
    noCaravans.aircraft = noCaravans.aircraft.filter((a) => a.aircraft.airframe_type !== "caravan");
    expect(scenarios(noCaravans).find((s) => s.key === "down")?.label).toBe("N301 down for maintenance");
  });

  it("says when a set holds exactly the scenario's ids", () => {
    expect(sameSet(new Set(["a", "b"]), ["b", "a"])).toBe(true);
    expect(sameSet(new Set(["a"]), ["a", "b"])).toBe(false);
    expect(sameSet(new Set(), [])).toBe(true);
  });
});
