import { beforeEach, describe, expect, it, vi } from "vitest";

const { ApiError, buildSchedule, applySchedule, revalidatePath } = vi.hoisted(() => {
  class ApiError extends Error {
    constructor(
      public status: number,
      public path: string,
      message: string,
    ) {
      super(message);
    }
  }
  return { ApiError, buildSchedule: vi.fn(), applySchedule: vi.fn(), revalidatePath: vi.fn() };
});

vi.mock("@/lib/api/client", () => ({ ApiError }));
vi.mock("@/lib/api/schedule-builder", () => ({ buildSchedule, applySchedule }));
vi.mock("next/cache", () => ({ revalidatePath }));

import { applyScheduleAction, buildScheduleAction } from "./actions";

const OPTIONS = {
  date: "2026-12-01",
  unavailablePilotIds: ["u-ann"],
  unavailableAircraftIds: [],
  medicalFlightIds: ["f-1"],
  keepCurrent: false,
  moveMinutes: 60,
  windows: [{ flight_id: "f-2", earliest: "08:00", latest: "10:00" }],
  deadlines: [{ flight_id: "f-2", stop: "PAHP", by: "11:00" }],
  vfrPistonsBySunset: true,
};

function refused(detail: unknown, status = 409) {
  return new ApiError(status, "/ops/schedule/apply", JSON.stringify({ detail }));
}

beforeEach(() => vi.clearAllMocks());

describe("buildScheduleAction", () => {
  it("asks for the day with the pilots out, the flights marked medical and the times free to move", async () => {
    buildSchedule.mockResolvedValue({ covered: 1 });
    expect(await buildScheduleAction(OPTIONS)).toEqual({ ok: true, result: { covered: 1 } });
    expect(buildSchedule).toHaveBeenCalledWith({
      date: "2026-12-01",
      unavailable_pilot_ids: ["u-ann"],
      unavailable_aircraft_ids: [],
      medical_flight_ids: ["f-1"],
      keep_current: false,
      move_minutes: 60,
      windows: [{ flight_id: "f-2", earliest: "08:00", latest: "10:00" }],
      deadlines: [{ flight_id: "f-2", stop: "PAHP", by: "11:00" }],
      vfr_pistons_by_sunset: true,
    });
  });

  it("says who may build", async () => {
    buildSchedule.mockRejectedValue(new ApiError(403, "/ops/schedule/build", "{}"));
    expect(await buildScheduleAction(OPTIONS)).toEqual({
      ok: false,
      error: "Only a dispatcher or an Exec Admin can build or apply a schedule.",
    });
  });
});

describe("applyScheduleAction", () => {
  const items = [{ flight_id: "f-1", pic_user_id: "u-ann", aircraft_id: "ac-1" }];

  it("applies and refreshes the schedule", async () => {
    applySchedule.mockResolvedValue({ flights_changed: 1, pilots_changed: 1, aircraft_changed: 0 });
    expect((await applyScheduleAction(items)).ok).toBe(true);
    expect(revalidatePath).toHaveBeenCalledWith("/schedule");
  });

  it.each([
    [{ error: "pilot_busy", full_name: "Bo Pilot", flight_number: "PGR800" }, "Bo Pilot is on PGR800 at that time now. Build again."],
    [{ error: "flight_not_schedulable", flight_number: "PGR701", status: "released" }, "PGR701 is released now, so it keeps its crew. Build again."],
    [{ error: "aircraft_type_mismatch", flight_number: "PGR701", tail_number: "N208CC" }, "N208CC isn't the type PGR701 is planned on."],
    [{ error: "departure_in_the_past", flight_number: "PGR702" }, "PGR702's new time has passed. Build again."],
    [{ error: "departure_on_another_day", flight_number: "PGR702" }, "PGR702 can only move on its own day."],
    [{ error: "flight_number_conflict", flight_number: "PGR702" }, "Another PGR702 already leaves at that time."],
  ])("says why it was refused: %o", async (detail, message) => {
    applySchedule.mockRejectedValue(refused(detail));
    expect(await applyScheduleAction(items)).toEqual({ ok: false, error: message });
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
