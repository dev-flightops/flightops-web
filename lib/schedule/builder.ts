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

/** The hours the timeline spans: 06:00 to 20:00, widened to every flight. */
export function hourSpan(flights: readonly BuildFlightRow[], zone: string, day: string): [number, number] {
  let start = 6;
  let end = 20;
  for (const f of flights) {
    start = Math.min(start, Math.floor(minuteOf(f.departs_at, zone, day) / 60));
    end = Math.max(end, Math.ceil(minuteOf(f.arrives_at, zone, day) / 60));
  }
  return [Math.max(0, start), Math.min(48, Math.max(end, start + 1))];
}

/** Where a flight sits on the timeline, as percentages of its width. */
export function place(
  flight: BuildFlightRow,
  zone: string,
  day: string,
  [start, end]: [number, number],
): { left: number; width: number } {
  const span = (end - start) * 60;
  const from = minuteOf(flight.departs_at, zone, day) - start * 60;
  const to = minuteOf(flight.arrives_at, zone, day) - start * 60;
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
    .sort((a, b) => a.departs_at.localeCompare(b.departs_at))
    .map((flight) => {
      const from = minuteOf(flight.departs_at, zone, day);
      let lane = ends.findIndex((end) => end <= from);
      if (lane < 0) {
        lane = ends.length;
        ends.push(0);
      }
      ends[lane] = minuteOf(flight.arrives_at, zone, day);
      return { flight, lane };
    });
}

/** The flights the proposal changes: what Apply offers, all ticked. */
export function changedFlightIds(result: BuildScheduleResponse): string[] {
  return result.flights.filter((r) => r.outcome === "assigned" || r.outcome === "changed").map((r) => r.flight_id);
}

/** What applying the ticked flights sends: each one's proposed PIC and aircraft. */
export function applyItems(rows: readonly BuildFlightRow[], ticked: ReadonlySet<string>): ApplyScheduleItem[] {
  return rows.flatMap((r) =>
    ticked.has(r.flight_id) &&
    (r.outcome === "assigned" || r.outcome === "changed") &&
    r.proposed_pic &&
    r.proposed_aircraft
      ? [{ flight_id: r.flight_id, pic_user_id: r.proposed_pic.id, aircraft_id: r.proposed_aircraft.id }]
      : [],
  );
}

export function hours(minutes: number): string {
  return `${(minutes / 60).toFixed(1)} h`;
}
