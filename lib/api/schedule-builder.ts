import { apiFetch } from "@/lib/api/client";
import type { UserRef } from "@/lib/api/types";

/** Build schedule: a proposed PIC and aircraft for each of a day's flights
 *  (ops `POST /schedule/build`). Writes nothing; `applySchedule` puts the
 *  accepted flights in place, all or none. */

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

export interface BuildScheduleRequest {
  date: string;
  unavailable_pilot_ids?: string[];
  unavailable_aircraft_ids?: string[];
  medical_flight_ids?: string[];
  keep_current?: boolean;
}

export interface ApplyScheduleItem {
  flight_id: string;
  pic_user_id: string;
  aircraft_id: string;
}

export interface ApplyScheduleResponse {
  flights_changed: number;
  pilots_changed: number;
  aircraft_changed: number;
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
