import { apiFetch } from "@/lib/api/client";
import type { UserRef } from "@/lib/api/types";

/** Build schedule: a proposed PIC and aircraft for each of a day's flights,
 *  and a new departure where dispatch lets times move (ops `POST
 *  /schedule/build`). Writes nothing; `applySchedule` puts the accepted
 *  flights in place, all or none. */

export type FlightKind = "medical" | "mail" | "passengers" | "freight" | "other";
export type BuildOutcome = "kept" | "assigned" | "changed" | "uncovered" | "fixed";

export interface AircraftRef {
  id: string;
  tail_number: string;
  airframe_type: string | null;
}

export interface BuildFlightRow {
  flight_id: string;
  flight_number: string;
  route: string;
  departs_at: string;
  arrives_at: string;
  block_minutes: number;
  kind: FlightKind;
  current_pic: UserRef | null;
  proposed_pic: UserRef | null;
  current_aircraft: AircraftRef | null;
  proposed_aircraft: AircraftRef | null;
  outcome: BuildOutcome;
  reason: string | null;
  /** The departure and arrival the plan proposes: as scheduled unless moved. */
  proposed_departs_at: string;
  proposed_arrives_at: string;
  /** Minutes the plan moves it, later positive; 0 when it keeps its time. */
  moved_minutes: number;
  /** When it may leave, when it may move. */
  earliest_at: string | null;
  latest_at: string | null;
}

export interface BuildPilotRow {
  pilot: UserRef;
  available: boolean;
  /** Where they start the day: where their last flight landed, else their station. */
  start_at: string | null;
  minutes: number;
  flights: number;
  minutes_left: number | null;
  note: string | null;
}

export interface BuildAircraftRow {
  aircraft: AircraftRef;
  available: boolean;
  /** Where it starts the day: where its last flight landed, else its base. */
  start_at: string | null;
  flights: number;
  note: string | null;
}

export interface BuildScheduleResponse {
  date: string;
  status: string;
  solve_ms: number;
  planned: number;
  covered: number;
  priority_flights: number;
  priority_covered: number;
  medical_covered: boolean;
  flights: BuildFlightRow[];
  pilots: BuildPilotRow[];
  aircraft: BuildAircraftRow[];
}

/** When a flight may leave, "HH:MM" on the company's clock on the plan's day. */
export interface DepartureWindow {
  flight_id: string;
  earliest: string;
  latest: string;
}

/** When a flight must land at one of its stops, "HH:MM" on the company's clock. */
export interface Deadline {
  flight_id: string;
  stop: string;
  by: string;
}

export interface BuildScheduleRequest {
  date: string;
  unavailable_pilot_ids?: string[];
  unavailable_aircraft_ids?: string[];
  medical_flight_ids?: string[];
  keep_current?: boolean;
  /** Every flight may leave this many minutes either side of its time; 0 keeps them. */
  move_minutes?: number;
  windows?: DepartureWindow[];
  deadlines?: Deadline[];
  /** VFR flights in piston aircraft take off and land between sunrise and sunset. */
  vfr_pistons_by_sunset?: boolean;
}

export interface ApplyScheduleItem {
  flight_id: string;
  pic_user_id: string;
  aircraft_id: string;
  /** The departure the plan moved it to; unset keeps its time. */
  departs_at?: string;
}

export interface ApplyScheduleResponse {
  flights_changed: number;
  pilots_changed: number;
  aircraft_changed: number;
  times_changed: number;
}

export async function buildSchedule(body: BuildScheduleRequest): Promise<BuildScheduleResponse> {
  return apiFetch<BuildScheduleResponse>("/ops/schedule/build", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function applySchedule(items: ApplyScheduleItem[]): Promise<ApplyScheduleResponse> {
  return apiFetch<ApplyScheduleResponse>("/ops/schedule/apply", {
    method: "POST",
    body: JSON.stringify({ items }),
  });
}
