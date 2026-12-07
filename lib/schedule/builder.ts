import type {
  ApplyScheduleItem,
  BuildFlightRow,
  BuildOutcome,
  BuildScheduleResponse,
  FlightKind,
} from "@/lib/api/schedule-builder";
import { utcToLocalInput } from "@/lib/format/local-time";

/** Build schedule: the proposal's timeline and what applying it sends. */

export const KIND_LABEL: Record<FlightKind, string> = {
  medical: "Medical",
  mail: "Mail",
  passengers: "Passengers",
  freight: "Freight",
  other: "Other",
};

/** Each kind's edge on its bar, as the schedule's blocks carry a status edge. */
export const KIND_EDGE: Record<FlightKind, string> = {
  medical: "border-l-status-red bg-status-red/10",
  mail: "border-l-status-blue bg-status-blue/10",
  passengers: "border-l-status-green bg-status-green/10",
  freight: "border-l-status-orange bg-status-orange/10",
  other: "border-l-status-gray bg-status-gray/10",
};

export const OUTCOME_LABEL: Record<BuildOutcome, string> = {
  kept: "Kept",
  assigned: "New",
  changed: "Changed",
  uncovered: "Uncovered",
  fixed: "Released",
};

/** Minutes into `day` (YYYY-MM-DD) on `zone`'s clock; past midnight runs on
 *  past 1,440. */
export function minuteOf(iso: string, zone: string, day: string): number {
  const local = utcToLocalInput(iso, zone);
  const days = Math.round((Date.parse(`${local.slice(0, 10)}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 86_400_000);
  return days * 1440 + Number(local.slice(11, 13)) * 60 + Number(local.slice(14, 16));
}

/** The hours the timeline spans: 06:00 to 20:00, widened to every flight
 *  where the plan puts it. */
export function hourSpan(flights: readonly BuildFlightRow[], zone: string, day: string): [number, number] {
  let start = 6;
  let end = 20;
  for (const f of flights) {
    start = Math.min(start, Math.floor(minuteOf(f.proposed_departs_at, zone, day) / 60));
    end = Math.max(end, Math.ceil(minuteOf(f.proposed_arrives_at, zone, day) / 60));
  }
  return [Math.max(0, start), Math.min(48, Math.max(end, start + 1))];
}

/** Where a flight sits on the timeline, at the plan's times, as
 *  percentages of its width. */
export function place(
  flight: BuildFlightRow,
  zone: string,
  day: string,
  [start, end]: [number, number],
): { left: number; width: number } {
  const span = (end - start) * 60;
  const from = minuteOf(flight.proposed_departs_at, zone, day) - start * 60;
  const to = minuteOf(flight.proposed_arrives_at, zone, day) - start * 60;
  return { left: (from / span) * 100, width: (Math.max(to - from, 1) / span) * 100 };
}

/** Uncovered flights on as few lines as keeps them apart. */
export function lanes(
  flights: readonly BuildFlightRow[],
  zone: string,
  day: string,
): { flight: BuildFlightRow; lane: number }[] {
  const ends: number[] = [];
  return [...flights]
    .sort((a, b) => a.proposed_departs_at.localeCompare(b.proposed_departs_at))
    .map((flight) => {
      const from = minuteOf(flight.proposed_departs_at, zone, day);
      let lane = ends.findIndex((end) => end <= from);
      if (lane < 0) {
        lane = ends.length;
        ends.push(0);
      }
      ends[lane] = minuteOf(flight.proposed_arrives_at, zone, day);
      return { flight, lane };
    });
}

/** The flights the proposal changes: what Apply offers, all ticked. */
export function changedFlightIds(result: BuildScheduleResponse): string[] {
  return result.flights.filter((r) => r.outcome === "assigned" || r.outcome === "changed").map((r) => r.flight_id);
}

/** What applying the ticked flights sends: each one's proposed PIC and
 *  aircraft, and its new departure when the plan moved it. */
export function applyItems(rows: readonly BuildFlightRow[], ticked: ReadonlySet<string>): ApplyScheduleItem[] {
  return rows.flatMap((r) =>
    ticked.has(r.flight_id) &&
    (r.outcome === "assigned" || r.outcome === "changed") &&
    r.proposed_pic &&
    r.proposed_aircraft
      ? [
          {
            flight_id: r.flight_id,
            pic_user_id: r.proposed_pic.id,
            aircraft_id: r.proposed_aircraft.id,
            ...(r.moved_minutes !== 0 ? { departs_at: r.proposed_departs_at } : {}),
          },
        ]
      : [],
  );
}

/** How far either side of its time every flight may move: the choices. */
export const MOVE_CHOICES: readonly { minutes: number; label: string }[] = [
  { minutes: 0, label: "Keep their times" },
  { minutes: 30, label: "Up to 30 min either way" },
  { minutes: 60, label: "Up to 1 h either way" },
  { minutes: 120, label: "Up to 2 h either way" },
  { minutes: 180, label: "Up to 3 h either way" },
  { minutes: 240, label: "Up to 4 h either way" },
];

/** "1 h 50 min", "40 min", "2 h". */
export function duration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h ? `${h} h` : "", m || !h ? `${m} min` : ""].filter(Boolean).join(" ");
}

/** "1 h 50 min later", "40 min earlier". */
export function shiftLabel(minutes: number): string {
  return `${duration(Math.abs(minutes))} ${minutes > 0 ? "later" : "earlier"}`;
}

/** "07:30": the time of day on the company's clock. */
export function clockOf(iso: string, zone: string): string {
  return utcToLocalInput(iso, zone).slice(11, 16);
}

/** The stops a flight lands at, in order, once each: where a deadline may be. */
export function stopsOf(route: string): string[] {
  return [...new Set(route.split(" → ").slice(1))];
}

/** A flight's own departure window, "HH:MM" on the company's clock. */
export interface WindowInput {
  earliest: string;
  latest: string;
}

/** A deadline at one of its stops. */
export interface DeadlineInput {
  stop: string;
  by: string;
}

/** The window the editor opens with: an hour either side of its time,
 *  within its day. */
export function defaultWindow(row: BuildFlightRow, zone: string): WindowInput {
  const at = Date.parse(row.departs_at);
  const day = utcToLocalInput(row.departs_at, zone).slice(0, 10);
  const within = (iso: string, fallback: string) =>
    utcToLocalInput(iso, zone).slice(0, 10) === day ? clockOf(iso, zone) : fallback;
  return {
    earliest: within(new Date(at - 3_600_000).toISOString(), "00:00"),
    latest: within(new Date(at + 3_600_000).toISOString(), "23:55"),
  };
}

/** Why the editor's times can't be used; null when they can. Both window
 *  times empty: no window of its own. */
export function timesProblem(window: WindowInput, deadline: DeadlineInput): string | null {
  if (Boolean(window.earliest) !== Boolean(window.latest)) return "Give both times it may leave between, or neither.";
  if (window.earliest && window.latest < window.earliest) return "The latest it may leave is before the earliest.";
  if (Boolean(deadline.stop) !== Boolean(deadline.by)) return "A deadline needs both the stop and the time.";
  return null;
}

export function hours(minutes: number): string {
  return `${(minutes / 60).toFixed(1)} h`;
}

export interface Scenario {
  key: string;
  label: string;
  /** Pilots out sick, aircraft down: replaces what's out now. */
  pilots: string[];
  aircraft: string[];
}

/** The demo's quick scenarios on this day's own pilots and aircraft: the
 *  busiest pilots out, the busiest Caravan down. Picked from the day's
 *  first proposal, so a scenario takes out the same ones each time. */
export function scenarios(baseline: BuildScheduleResponse): Scenario[] {
  const busy = baseline.pilots
    .filter((p) => p.available && p.minutes > 0)
    .sort((a, b) => b.minutes - a.minutes || a.pilot.full_name.localeCompare(b.pilot.full_name))
    .map((p) => p.pilot.id);
  const flying = baseline.aircraft
    .filter((a) => a.available && a.flights > 0)
    .sort((a, b) => b.flights - a.flights || a.aircraft.tail_number.localeCompare(b.aircraft.tail_number));
  const caravan = flying.find((a) => /caravan|208/i.test(a.aircraft.airframe_type ?? ""));
  const down = caravan ?? flying[0];
  const what = caravan ? "Caravan" : (down?.aircraft.tail_number ?? "");
  const out: Scenario[] = [{ key: "normal", label: "Normal day", pilots: [], aircraft: [] }];
  if (busy.length >= 1) out.push({ key: "sick", label: "One pilot calls in sick", pilots: busy.slice(0, 1), aircraft: [] });
  if (down) out.push({ key: "down", label: `${what} down for maintenance`, pilots: [], aircraft: [down.aircraft.id] });
  if (busy.length >= 2 && down) {
    out.push({ key: "bad", label: `Bad day: 2 sick + ${what} down`, pilots: busy.slice(0, 2), aircraft: [down.aircraft.id] });
  }
  if (busy.length >= 3 && down) {
    out.push({ key: "worst", label: `Worst case: 3 sick + ${what} down`, pilots: busy.slice(0, 3), aircraft: [down.aircraft.id] });
  }
  return out;
}

/** Whether the set holds exactly these ids. */
export function sameSet(set: ReadonlySet<string>, ids: readonly string[]): boolean {
  return set.size === ids.length && ids.every((id) => set.has(id));
}
