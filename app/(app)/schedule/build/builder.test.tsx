import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { buildScheduleAction, applyScheduleAction } = vi.hoisted(() => ({
  buildScheduleAction: vi.fn(),
  applyScheduleAction: vi.fn(),
}));

vi.mock("./actions", () => ({ buildScheduleAction, applyScheduleAction }));

import type { BuildFlightRow, BuildScheduleResponse } from "@/lib/api/schedule-builder";

import { ScheduleBuilder } from "./builder";

const ANN = { id: "u-ann", full_name: "Ann Pilot", email: "ann@t.local" };
const BO = { id: "u-bo", full_name: "Bo Pilot", email: "bo@t.local" };
const N1 = { id: "ac-1", tail_number: "N100PA", airframe_type: "c207" };
const N2 = { id: "ac-2", tail_number: "N200PA", airframe_type: "c207" };

/** A flight at its scheduled time: the plan doesn't move it. */
function asScheduled(
  f: Omit<BuildFlightRow, "proposed_departs_at" | "proposed_arrives_at" | "moved_minutes" | "earliest_at" | "latest_at">,
): BuildFlightRow {
  return {
    ...f,
    proposed_departs_at: f.departs_at,
    proposed_arrives_at: f.arrives_at,
    moved_minutes: 0,
    earliest_at: null,
    latest_at: null,
  };
}

function day(over: Partial<BuildScheduleResponse> = {}): BuildScheduleResponse {
  return {
    date: "2026-12-01",
    status: "optimal",
    solve_ms: 12,
    planned: 3,
    covered: 2,
    priority_flights: 1,
    priority_covered: 1,
    medical_covered: true,
    flights: [
      asScheduled({
        flight_id: "f-mail",
        flight_number: "PGR701",
        route: "PABE → PAKN → PABE",
        departs_at: "2026-12-01T17:00:00Z",
        arrives_at: "2026-12-01T19:00:00Z",
        block_minutes: 120,
        kind: "mail",
        current_pic: BO,
        proposed_pic: ANN,
        current_aircraft: N1,
        proposed_aircraft: N1,
        outcome: "changed",
        reason: null,
      }),
      asScheduled({
        flight_id: "f-pax",
        flight_number: "PGR702",
        route: "PABE → PFKW",
        departs_at: "2026-12-01T18:00:00Z",
        arrives_at: "2026-12-01T19:00:00Z",
        block_minutes: 60,
        kind: "passengers",
        current_pic: null,
        proposed_pic: BO,
        current_aircraft: N2,
        proposed_aircraft: N2,
        outcome: "assigned",
        reason: null,
      }),
      asScheduled({
        flight_id: "f-freight",
        flight_number: "PGR703",
        route: "PABE → PAKI",
        departs_at: "2026-12-01T18:30:00Z",
        arrives_at: "2026-12-01T19:30:00Z",
        block_minutes: 60,
        kind: "freight",
        current_pic: null,
        proposed_pic: null,
        current_aircraft: N2,
        proposed_aircraft: null,
        outcome: "uncovered",
        reason: "The pilots and aircraft who could take it are on higher-priority flights.",
      }),
    ],
    pilots: [
      { pilot: ANN, available: true, start_at: "PABE", minutes: 120, flights: 1, minutes_left: 480, note: null },
      { pilot: BO, available: true, start_at: null, minutes: 60, flights: 1, minutes_left: 480, note: null },
    ],
    aircraft: [
      { aircraft: N1, available: true, start_at: "PABE", flights: 1, note: null },
      { aircraft: N2, available: true, start_at: "PADU", flights: 1, note: "Grounded: oil leak" },
    ],
    ...over,
  };
}

function renderBuilder(result = day()) {
  return render(<ScheduleBuilder date="2026-12-01" zone="America/Anchorage" initial={result} />);
}

beforeEach(() => {
  vi.clearAllMocks();
  buildScheduleAction.mockResolvedValue({ ok: true, result: day() });
  applyScheduleAction.mockResolvedValue({ ok: true, applied: { flights_changed: 2, pilots_changed: 2, aircraft_changed: 0 } });
});

describe("ScheduleBuilder", () => {
  it("shows the day's numbers, the proposal and why a flight is uncovered", () => {
    renderBuilder();
    expect(screen.getByText("2 / 3")).toBeTruthy();
    expect(screen.getByText("flights covered")).toBeTruthy();
    expect(screen.getByText("12 ms")).toBeTruthy();
    const table = screen.getByRole("region", { name: "Flights" });
    expect(within(table).getByText("was Bo Pilot")).toBeTruthy();
    expect(within(table).getByText(/on higher-priority flights/)).toBeTruthy();
    // The aircraft's own note, from the builder; where the pilots start.
    expect(screen.getAllByText("Grounded: oil leak").length).toBeGreaterThan(0);
    expect(screen.getByText("PABE · 1 flight · 2.0 h of 8.0 h")).toBeTruthy();
    expect(screen.getByText("PABE · C207")).toBeTruthy();
  });

  it("builds again without a pilot who's out", async () => {
    renderBuilder();
    const pilots = screen.getByRole("region", { name: "Pilots" });
    fireEvent.click(within(pilots).getByRole("button", { name: /Ann Pilot/ }));
    await waitFor(() => expect(buildScheduleAction).toHaveBeenCalledTimes(1));
    expect(buildScheduleAction).toHaveBeenCalledWith({
      date: "2026-12-01",
      unavailablePilotIds: ["u-ann"],
      unavailableAircraftIds: [],
      medicalFlightIds: [],
      keepCurrent: true,
      moveMinutes: 0,
      windows: [],
      deadlines: [],
      vfrPistonsBySunset: false,
    });
    expect(within(pilots).getByRole("button", { name: /Ann Pilot/ }).getAttribute("aria-pressed")).toBe("true");
  });

  it("builds again with an aircraft down or a flight marked medical", async () => {
    renderBuilder();
    fireEvent.click(within(screen.getByRole("region", { name: "Aircraft" })).getByRole("button", { name: /N200PA/ }));
    await waitFor(() => expect(buildScheduleAction).toHaveBeenCalledTimes(1));
    expect(buildScheduleAction.mock.calls[0][0].unavailableAircraftIds).toEqual(["ac-2"]);

    const table = screen.getByRole("region", { name: "Flights" });
    fireEvent.click(within(table).getAllByRole("button", { name: "Mark medical" })[2]);
    await waitFor(() => expect(buildScheduleAction).toHaveBeenCalledTimes(2));
    expect(buildScheduleAction.mock.calls[1][0]).toMatchObject({
      unavailableAircraftIds: ["ac-2"],
      medicalFlightIds: ["f-freight"],
    });
  });

  it("applies the ticked changes, and only those", async () => {
    renderBuilder();
    const apply = screen.getByRole("button", { name: "Apply 2 flights" });
    fireEvent.click(screen.getByRole("checkbox", { name: "Apply PGR702" }));
    expect(screen.getByRole("button", { name: "Apply 1 flight" })).toBe(apply);
    fireEvent.click(apply);
    await waitFor(() => expect(applyScheduleAction).toHaveBeenCalledTimes(1));
    expect(applyScheduleAction).toHaveBeenCalledWith([{ flight_id: "f-mail", pic_user_id: "u-ann", aircraft_id: "ac-1" }]);
    expect(await screen.findByText(/Applied to 2 flights/)).toBeTruthy();
    // And builds again, so the page shows what's in place.
    expect(buildScheduleAction).toHaveBeenCalledTimes(1);
  });

  it("says why an apply was refused", async () => {
    applyScheduleAction.mockResolvedValue({ ok: false, error: "Bo Pilot is on PGR800 at that time now. Build again." });
    renderBuilder();
    fireEvent.click(screen.getByRole("button", { name: "Apply 2 flights" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Bo Pilot is on PGR800");
  });

  it("won't apply a proposal built before a change that failed to build", async () => {
    buildScheduleAction.mockResolvedValue({ ok: false, error: "The build didn't go through (HTTP 500)." });
    renderBuilder();
    fireEvent.click(within(screen.getByRole("region", { name: "Pilots" })).getByRole("button", { name: /Ann Pilot/ }));
    expect((await screen.findByRole("alert")).textContent).toContain("HTTP 500");
    const button = screen.getByRole("button", { name: "Build again to apply" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(applyScheduleAction).not.toHaveBeenCalled();

    buildScheduleAction.mockResolvedValue({ ok: true, result: day() });
    fireEvent.click(screen.getByRole("button", { name: "Build again" }));
    expect(await screen.findByRole("button", { name: "Apply 2 flights" })).toBeTruthy();
  });

  it("plays the demo's quick scenarios on the day's own pilots and aircraft", async () => {
    renderBuilder();
    const quick = screen.getByRole("region", { name: "Quick scenarios" });
    expect(within(quick).getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Normal day",
      "One pilot calls in sick",
      "N100PA down for maintenance",
      "Bad day: 2 sick + N100PA down",
    ]);
    expect(within(quick).getByRole("button", { name: "Normal day" }).getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(within(quick).getByRole("button", { name: "Bad day: 2 sick + N100PA down" }));
    await waitFor(() => expect(buildScheduleAction).toHaveBeenCalledTimes(1));
    // The busiest first: Ann flies 2 hours, Bo 1.
    expect(buildScheduleAction.mock.calls[0][0]).toMatchObject({
      unavailablePilotIds: ["u-ann", "u-bo"],
      unavailableAircraftIds: ["ac-1"],
    });
    await waitFor(() =>
      expect(within(quick).getByRole("button", { name: "Bad day: 2 sick + N100PA down" }).getAttribute("aria-pressed")).toBe("true"),
    );

    fireEvent.click(within(quick).getByRole("button", { name: "Normal day" }));
    await waitFor(() => expect(buildScheduleAction).toHaveBeenCalledTimes(2));
    expect(buildScheduleAction.mock.calls[1][0]).toMatchObject({ unavailablePilotIds: [], unavailableAircraftIds: [] });
  });

  it("shows each pilot's flying against their limit, the legend and how it works", () => {
    renderBuilder();
    const flying = screen.getByRole("region", { name: "Pilot flight time" });
    expect(within(flying).getByText("2.0 h / 8.0 h")).toBeTruthy();
    expect(within(flying).getByText("1.0 h / 8.0 h")).toBeTruthy();
    expect(screen.getByText("Could not be covered")).toBeTruthy();
    expect(screen.getByRole("region", { name: "How this works" }).textContent).toContain("Google OR-Tools");
  });

  it("lets every flight move, shows the one the plan moves and applies its new time", async () => {
    const moved = day();
    moved.flights[1] = {
      ...moved.flights[1],
      proposed_departs_at: "2026-12-01T19:50:00Z",
      proposed_arrives_at: "2026-12-01T20:50:00Z",
      moved_minutes: 110,
      earliest_at: "2026-12-01T16:00:00Z",
      latest_at: "2026-12-01T20:00:00Z",
    };
    buildScheduleAction.mockResolvedValue({ ok: true, result: moved });
    renderBuilder();
    fireEvent.change(screen.getByRole("combobox", { name: /Flights may move/ }), { target: { value: "120" } });
    await waitFor(() => expect(buildScheduleAction).toHaveBeenCalledTimes(1));
    expect(buildScheduleAction.mock.calls[0][0]).toMatchObject({ moveMinutes: 120, windows: [], deadlines: [] });
    const table = screen.getByRole("region", { name: "Flights" });
    // 09:00 AKST, moved to 10:50.
    expect(await within(table).findByText("1 h 50 min later, was 09:00")).toBeTruthy();
    expect(within(table).getByText("10:50 AKST")).toBeTruthy();
    expect(screen.getByText("flight moved")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Apply 2 flights" }));
    await waitFor(() => expect(applyScheduleAction).toHaveBeenCalledTimes(1));
    expect(applyScheduleAction.mock.calls[0][0]).toContainEqual({
      flight_id: "f-pax",
      pic_user_id: "u-bo",
      aircraft_id: "ac-2",
      departs_at: "2026-12-01T19:50:00Z",
    });
  });

  it("holds VFR pistons to daylight when asked", async () => {
    renderBuilder();
    fireEvent.click(screen.getByRole("checkbox", { name: /VFR pistons by daylight only/ }));
    await waitFor(() => expect(buildScheduleAction).toHaveBeenCalledTimes(1));
    expect(buildScheduleAction.mock.calls[0][0]).toMatchObject({ vfrPistonsBySunset: true });
  });

  it("sets a flight's own window and a deadline at one of its stops, and clears them", async () => {
    renderBuilder();
    const table = screen.getByRole("region", { name: "Flights" });
    fireEvent.click(within(table).getAllByRole("button", { name: "Set window" })[0]);
    const form = screen.getByRole("form", { name: "Window for PGR701" });
    // An hour either side of its 08:00 to start with.
    expect((within(form).getByLabelText("PGR701 earliest departure") as HTMLInputElement).value).toBe("07:00");
    expect((within(form).getByLabelText("PGR701 latest departure") as HTMLInputElement).value).toBe("09:00");
    expect(within(form).getAllByRole("option").map((o) => o.textContent)).toEqual(["No deadline", "PAKN", "PABE"]);
    fireEvent.change(within(form).getByLabelText("PGR701 earliest departure"), { target: { value: "06:30" } });
    fireEvent.change(within(form).getByLabelText("PGR701 deadline stop"), { target: { value: "PAKN" } });
    fireEvent.change(within(form).getByLabelText("PGR701 deadline"), { target: { value: "09:15" } });
    fireEvent.click(within(form).getByRole("button", { name: "Build with these" }));
    await waitFor(() => expect(buildScheduleAction).toHaveBeenCalledTimes(1));
    expect(buildScheduleAction.mock.calls[0][0]).toMatchObject({
      windows: [{ flight_id: "f-mail", earliest: "06:30", latest: "09:00" }],
      deadlines: [{ flight_id: "f-mail", stop: "PAKN", by: "09:15" }],
    });
    expect(await within(table).findByText("may leave 06:30–09:00")).toBeTruthy();
    expect(within(table).getByText("at PAKN by 09:15")).toBeTruthy();

    fireEvent.click(within(table).getByRole("button", { name: "Change window" }));
    const again = screen.getByRole("form", { name: "Window for PGR701" });
    expect((within(again).getByLabelText("PGR701 earliest departure") as HTMLInputElement).value).toBe("06:30");
    fireEvent.click(within(again).getByRole("button", { name: "Clear" }));
    await waitFor(() => expect(buildScheduleAction).toHaveBeenCalledTimes(2));
    expect(buildScheduleAction.mock.calls[1][0]).toMatchObject({ windows: [], deadlines: [] });
  });

  it("won't use a window that ends before it starts", () => {
    renderBuilder();
    const table = screen.getByRole("region", { name: "Flights" });
    fireEvent.click(within(table).getAllByRole("button", { name: "Set window" })[0]);
    const form = screen.getByRole("form", { name: "Window for PGR701" });
    fireEvent.change(within(form).getByLabelText("PGR701 latest departure"), { target: { value: "06:00" } });
    fireEvent.click(within(form).getByRole("button", { name: "Build with these" }));
    expect(within(form).getByRole("alert").textContent).toBe("The latest it may leave is before the earliest.");
    expect(buildScheduleAction).not.toHaveBeenCalled();
  });

  it("has nothing to apply when the proposal changes nothing", () => {
    const quiet = day();
    quiet.flights = quiet.flights.map((f) => ({ ...f, outcome: f.outcome === "uncovered" ? f.outcome : "kept" }));
    renderBuilder(quiet);
    expect((screen.getByRole("button", { name: "Nothing to apply" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
