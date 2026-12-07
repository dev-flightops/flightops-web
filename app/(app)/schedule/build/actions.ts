"use server";

import { revalidatePath } from "next/cache";

import { ApiError } from "@/lib/api/client";
import {
  applySchedule,
  buildSchedule,
  type ApplyScheduleItem,
  type ApplyScheduleResponse,
  type BuildScheduleResponse,
  type Deadline,
  type DepartureWindow,
} from "@/lib/api/schedule-builder";

export interface BuildOptions {
  date: string;
  unavailablePilotIds: string[];
  unavailableAircraftIds: string[];
  medicalFlightIds: string[];
  keepCurrent: boolean;
  /** Every flight may leave this many minutes either side of its time; 0 keeps them. */
  moveMinutes: number;
  windows: DepartureWindow[];
  deadlines: Deadline[];
  vfrPistonsBySunset: boolean;
}

export type BuildState = { ok: true; result: BuildScheduleResponse } | { ok: false; error: string };
export type ApplyState = { ok: true; applied: ApplyScheduleResponse } | { ok: false; error: string };

function detailOf(message: string): Record<string, unknown> | string | undefined {
  try {
    return (JSON.parse(message) as { detail?: Record<string, unknown> | string }).detail;
  } catch {
    return undefined;
  }
}

function why(err: unknown, what: string): string {
  if (!(err instanceof ApiError)) return "Could not reach the server. Try again in a moment.";
  if (err.status === 401) return "Your session expired. Sign in again, then retry.";
  if (err.status === 403) return "Only a dispatcher or an Exec Admin can build or apply a schedule.";
  const detail = detailOf(err.message);
  const d = typeof detail === "object" && detail !== null ? detail : {};
  switch (d.error ?? detail) {
    case "flight_not_schedulable":
      return `${d.flight_number} is ${d.status} now, so it keeps its crew. Build again.`;
    case "pilot_busy":
      return `${d.full_name} is on ${d.flight_number} at that time now. Build again.`;
    case "aircraft_busy":
      return `That aircraft is on ${d.flight_number} at that time now. Build again.`;
    case "aircraft_type_mismatch":
      return `${d.tail_number} isn't the type ${d.flight_number} is planned on.`;
    case "aircraft_not_active":
      return `${d.tail_number} isn't in service any more. Build again.`;
    case "pilot_not_active":
      return `${d.full_name} is no longer active. Build again.`;
    case "already_seated":
      return `${d.full_name} is already crewed on ${d.flight_number} in another seat.`;
    case "more_passengers_than_seats":
      return "An aircraft in the plan hasn't the seats for its flight's passengers. Build again.";
    case "no_schedule":
      return "The builder found no schedule for this day. Try again, or with fewer pilots or aircraft out.";
    case "departure_in_the_past":
      return `${d.flight_number}'s new time has passed. Build again.`;
    case "departure_on_another_day":
      return `${d.flight_number} can only move on its own day.`;
    case "flight_number_conflict":
      return `Another ${d.flight_number} already leaves at that time.`;
  }
  return `The ${what} didn't go through (HTTP ${err.status}).`;
}

/** Propose the day's PICs and aircraft with these pilots and aircraft out,
 *  these flights marked medical, and the times free to move as set.
 *  Writes nothing. */
export async function buildScheduleAction(options: BuildOptions): Promise<BuildState> {
  try {
    const result = await buildSchedule({
      date: options.date,
      unavailable_pilot_ids: options.unavailablePilotIds,
      unavailable_aircraft_ids: options.unavailableAircraftIds,
      medical_flight_ids: options.medicalFlightIds,
      keep_current: options.keepCurrent,
      move_minutes: options.moveMinutes,
      windows: options.windows,
      deadlines: options.deadlines,
      vfr_pistons_by_sunset: options.vfrPistonsBySunset,
    });
    return { ok: true, result };
  } catch (err) {
    return { ok: false, error: why(err, "build") };
  }
}

/** Put the ticked flights' PICs, aircraft and new times in place, all or none. */
export async function applyScheduleAction(items: ApplyScheduleItem[]): Promise<ApplyState> {
  try {
    const applied = await applySchedule(items);
    revalidatePath("/schedule");
    return { ok: true, applied };
  } catch (err) {
    return { ok: false, error: why(err, "change") };
  }
}
