import { describe, expect, it } from "vitest";

import type { BuildFlightRow, BuildScheduleResponse } from "@/lib/api/schedule-builder";

import { applyItems, changedFlightIds, hours, hourSpan, lanes, minuteOf, place } from "./builder";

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
