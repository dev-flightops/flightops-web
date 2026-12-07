"use client";

import Link from "next/link";
import { Fragment, useMemo, useState, useTransition } from "react";

import { buttonOutline, buttonSolid, linkCaps } from "@/components/ff/controls";
import { SpinnerGlyph } from "@/components/ff/glyphs";
import type { BuildFlightRow, BuildPilotRow, BuildScheduleResponse, FlightKind } from "@/lib/api/schedule-builder";
import { localClock, zoneAbbreviation } from "@/lib/format/local-time";
import {
  applyItems,
  changedFlightIds,
  clockOf,
  defaultWindow,
  hours,
  hourSpan,
  KIND_EDGE,
  KIND_LABEL,
  lanes,
  MOVE_CHOICES,
  OUTCOME_LABEL,
  place,
  sameSet,
  scenarios,
  shiftLabel,
  stopsOf,
  timesProblem,
  type DeadlineInput,
  type WindowInput,
} from "@/lib/schedule/builder";

import { applyScheduleAction, buildScheduleAction, type BuildOptions } from "./actions";

const ROW_PX = 52;

function toggled(set: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(set);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

/** `record` with `id` set to `value`, or without it when `value` is null. */
function withEntry<T>(record: Readonly<Record<string, T>>, id: string, value: T | null): Record<string, T> {
  const next = { ...record };
  if (value === null) delete next[id];
  else next[id] = value;
  return next;
}

/** What a rebuild changes; the rest stays as set. */
interface Changes {
  pilots?: Set<string>;
  aircraft?: Set<string>;
  medical?: Set<string>;
  keep?: boolean;
  move?: number;
  sunset?: boolean;
  windows?: Record<string, WindowInput>;
  deadlines?: Record<string, DeadlineInput>;
}

/**
 * The proposal for a day, and what-if: take a pilot or an aircraft out,
 * mark a flight medical, or let the times move (every flight, or one in
 * its own window, with a deadline at a stop), and the day is built again.
 * Applying puts the ticked flights' PICs, aircraft and new times in place,
 * all or none.
 */
export function ScheduleBuilder({
  date,
  zone,
  initial,
}: {
  date: string;
  /** The company's zone: the timeline's hours. */
  zone: string;
  initial: BuildScheduleResponse;
}) {
  const [result, setResult] = useState(initial);
  // The day as first built, with everyone in: what the quick scenarios
  // pick their pilots and aircraft from, the same each time.
  const [baseline] = useState(initial);
  const presets = useMemo(() => scenarios(baseline), [baseline]);
  const [outPilots, setOutPilots] = useState<Set<string>>(new Set());
  const [outAircraft, setOutAircraft] = useState<Set<string>>(new Set());
  const [medical, setMedical] = useState<Set<string>>(new Set());
  const [keepCurrent, setKeepCurrent] = useState(true);
  const [moveMinutes, setMoveMinutes] = useState(0);
  const [bySunset, setBySunset] = useState(false);
  const [windows, setWindows] = useState<Record<string, WindowInput>>({});
  const [deadlines, setDeadlines] = useState<Record<string, DeadlineInput>>({});
  // The flight whose window and deadline are open for editing.
  const [editing, setEditing] = useState<string | null>(null);
  const [ticked, setTicked] = useState<Set<string>>(() => new Set(changedFlightIds(initial)));
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  // The proposal on screen was built for options since changed (a build
  // failed, or one is under way): it can't be applied (Codex, #517).
  const [stale, setStale] = useState(false);
  const [pending, startTransition] = useTransition();

  function optionsFor(next: Changes = {}): BuildOptions {
    const own = next.windows ?? windows;
    const due = next.deadlines ?? deadlines;
    return {
      date,
      unavailablePilotIds: [...(next.pilots ?? outPilots)],
      unavailableAircraftIds: [...(next.aircraft ?? outAircraft)],
      medicalFlightIds: [...(next.medical ?? medical)],
      keepCurrent: next.keep ?? keepCurrent,
      moveMinutes: next.move ?? moveMinutes,
      windows: Object.entries(own).map(([flight_id, w]) => ({ flight_id, ...w })),
      deadlines: Object.entries(due).map(([flight_id, d]) => ({ flight_id, ...d })),
      vfrPistonsBySunset: next.sunset ?? bySunset,
    };
  }

  function rebuild(next: Changes = {}) {
    const options = optionsFor(next);
    setError(null);
    setDone(null);
    setStale(true);
    startTransition(async () => {
      const state = await buildScheduleAction(options);
      if (!state.ok) {
        setError(state.error);
        return;
      }
      setResult(state.result);
      setTicked(new Set(changedFlightIds(state.result)));
      setStale(false);
    });
  }

  function apply() {
    const items = applyItems(result.flights, ticked);
    if (stale || items.length === 0) return;
    setError(null);
    setDone(null);
    startTransition(async () => {
      const state = await applyScheduleAction(items);
      if (!state.ok) {
        setError(state.error);
        return;
      }
      // What's on screen is now in place: built again below before any more.
      setStale(true);
      const { flights_changed: flights, aircraft_changed: tails, times_changed: times } = state.applied;
      setDone(
        `Applied to ${flights} flight${flights === 1 ? "" : "s"}` +
          (tails ? `, ${tails} on another aircraft` : "") +
          (times ? `, ${times} at a new time` : "") +
          ". Release still checks each one.",
      );
      // Applied: the moved flights' new times are now their own.
      const again = await buildScheduleAction(optionsFor());
      if (again.ok) {
        setResult(again.result);
        setTicked(new Set(changedFlightIds(again.result)));
        setStale(false);
      }
    });
  }

  const toApply = applyItems(result.flights, ticked);
  const hasMedical = result.flights.some((f) => f.kind === "medical" && f.outcome !== "fixed");
  const moved = result.flights.filter((f) => f.moved_minutes !== 0).length;

  return (
    <div className="mt-6 space-y-6">
      <section aria-label="Summary" className="flex flex-wrap gap-3">
        <Stat label="flights covered" value={`${result.covered} / ${result.planned}`} warn={result.covered < result.planned} />
        <Stat
          label="mail and medical covered"
          value={`${result.priority_covered} / ${result.priority_flights}`}
          warn={result.priority_covered < result.priority_flights}
        />
        {hasMedical ? (
          <Stat label="medical flight covered" value={result.medical_covered ? "Yes" : "No"} warn={!result.medical_covered} />
        ) : null}
        {moved > 0 ? <Stat label={moved === 1 ? "flight moved" : "flights moved"} value={String(moved)} /> : null}
        <Stat
          label={result.status === "optimal" ? "to solve" : "to solve (best found in the time)"}
          value={result.solve_ms < 1 ? "<1 ms" : `${result.solve_ms} ms`}
        />
        {pending ? (
          <p className="flex items-center gap-2 self-center text-sm text-muted-foreground" role="status">
            <SpinnerGlyph className="h-4 w-4 animate-spin" aria-hidden="true" />
            Building…
          </p>
        ) : null}
      </section>

      {error ? (
        <p role="alert" className="border border-status-red/30 bg-status-red/10 px-4 py-2.5 text-sm text-status-red">
          {error}
        </p>
      ) : null}
      {done ? (
        <p role="status" className="border border-status-green/30 bg-status-green/10 px-4 py-2.5 text-sm text-status-green">
          {done}{" "}
          <Link href={`/schedule?date=${date}`} className={linkCaps}>
            See the schedule
          </Link>
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[16rem_minmax(0,1fr)]">
        <aside className="space-y-5" aria-label="What if">
          <section aria-label="Quick scenarios">
            <h2 className="eyebrow mb-2">Quick scenarios</h2>
            <div className="space-y-1.5">
              {presets.map((s) => {
                const on = sameSet(outPilots, s.pilots) && sameSet(outAircraft, s.aircraft);
                return (
                  <button
                    key={s.key}
                    type="button"
                    aria-pressed={on}
                    disabled={pending}
                    onClick={() => {
                      const pilots = new Set(s.pilots);
                      const aircraft = new Set(s.aircraft);
                      setOutPilots(pilots);
                      setOutAircraft(aircraft);
                      rebuild({ pilots, aircraft });
                    }}
                    className={`block w-full border px-3 py-2 text-left text-sm text-foreground disabled:opacity-60 ${
                      on ? "border-primary/40 bg-primary/10" : "border-border bg-card hover:border-primary/40"
                    }`}
                  >
                    {s.label}
                  </button>
                );
              })}
            </div>
          </section>
          <section aria-label="Times" className="space-y-3">
            <h2 className="eyebrow">Times</h2>
            <label className="block text-sm text-foreground">
              <span className="field-label">Flights may move</span>
              <select
                value={moveMinutes}
                disabled={pending}
                onChange={(e) => {
                  const move = Number(e.target.value);
                  setMoveMinutes(move);
                  rebuild({ move });
                }}
                className="ff-input w-full px-3 py-2 text-sm"
              >
                {MOVE_CHOICES.map((c) => (
                  <option key={c.minutes} value={c.minutes}>
                    {c.label}
                  </option>
                ))}
              </select>
              <span className="mt-1 block text-xs text-muted-foreground">
                A flight moves only when that covers more. Its own window, set in the table, wins.
              </span>
            </label>
            <label className="flex items-start gap-2 text-sm text-foreground">
              <input
                type="checkbox"
                checked={bySunset}
                disabled={pending}
                onChange={(e) => {
                  setBySunset(e.target.checked);
                  rebuild({ sunset: e.target.checked });
                }}
                className="mt-0.5"
              />
              <span>
                VFR pistons by daylight only
                <span className="block text-xs text-muted-foreground">
                  Every takeoff and landing between sunrise and sunset.
                </span>
              </span>
            </label>
          </section>
          <Toggles
            title="Pilots"
            items={[...result.pilots].sort((a, b) => a.pilot.full_name.localeCompare(b.pilot.full_name)).map((p) => ({
              id: p.pilot.id,
              name: p.pilot.full_name,
              sub:
                p.note ??
                (p.available
                  ? (p.start_at ? `${p.start_at} · ` : "") +
                    `${p.flights} flight${p.flights === 1 ? "" : "s"} · ${hours(p.minutes)}` +
                    (p.minutes_left !== null ? ` of ${hours(p.minutes_left)}` : "")
                  : null),
              out: outPilots.has(p.pilot.id),
            }))}
            outLabel="Out"
            inLabel="Available"
            disabled={pending}
            onToggle={(id) => {
              const next = toggled(outPilots, id);
              setOutPilots(next);
              rebuild({ pilots: next });
            }}
          />
          <Toggles
            title="Aircraft"
            items={[...result.aircraft].sort((a, b) => a.aircraft.tail_number.localeCompare(b.aircraft.tail_number)).map((a) => ({
              id: a.aircraft.id,
              name: a.aircraft.tail_number,
              sub:
                a.note ??
                ([a.start_at, a.aircraft.airframe_type?.toUpperCase()].filter(Boolean).join(" · ") || null),
              out: outAircraft.has(a.aircraft.id),
            }))}
            outLabel="Down"
            inLabel="In service"
            disabled={pending}
            onToggle={(id) => {
              const next = toggled(outAircraft, id);
              setOutAircraft(next);
              rebuild({ aircraft: next });
            }}
          />
          <label className="flex items-start gap-2 text-sm text-foreground">
            <input
              type="checkbox"
              checked={keepCurrent}
              disabled={pending}
              onChange={(e) => {
                setKeepCurrent(e.target.checked);
                rebuild({ keep: e.target.checked });
              }}
              className="mt-0.5"
            />
            <span>
              Keep the current assignments where they work
              <span className="block text-xs text-muted-foreground">
                Off: start fresh and even out the pilots&apos; days.
              </span>
            </span>
          </label>
        </aside>

        <div className="min-w-0 space-y-6">
          <Timeline result={result} zone={zone} date={date} />
          <Legend />
          <div className="grid gap-6 lg:grid-cols-2">
            <FlightTime pilots={result.pilots} />
            <HowItWorks />
          </div>
          <FlightTable
            rows={result.flights}
            zone={zone}
            ticked={ticked}
            medical={medical}
            windows={windows}
            deadlines={deadlines}
            editing={editing}
            disabled={pending}
            onTick={(id) => setTicked(toggled(ticked, id))}
            onMedical={(id) => {
              const next = toggled(medical, id);
              setMedical(next);
              rebuild({ medical: next });
            }}
            onEdit={(id) => setEditing(editing === id ? null : id)}
            onTimes={(id, window, deadline) => {
              const nextWindows = withEntry(windows, id, window);
              const nextDeadlines = withEntry(deadlines, id, deadline);
              setWindows(nextWindows);
              setDeadlines(nextDeadlines);
              setEditing(null);
              rebuild({ windows: nextWindows, deadlines: nextDeadlines });
            }}
          />
          <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
            <button type="button" className={buttonSolid} disabled={pending || stale || toApply.length === 0} onClick={apply}>
              {stale && !pending
                ? "Build again to apply"
                : toApply.length === 0
                  ? "Nothing to apply"
                  : `Apply ${toApply.length} flight${toApply.length === 1 ? "" : "s"}`}
            </button>
            <button type="button" className={buttonOutline} disabled={pending} onClick={() => rebuild()}>
              Build again
            </button>
            <p className="text-xs text-muted-foreground">
              Applying puts each ticked flight&apos;s PIC, aircraft and new time in place, all or none. A moved flight&apos;s
              legs and bookings move with it. Release still checks every flight.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

const LEGEND: FlightKind[] = ["medical", "mail", "passengers", "freight"];

function Legend() {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {LEGEND.map((kind) => (
        <span key={kind} className="flex items-center gap-1.5">
          <span aria-hidden="true" className={`h-3 w-3 border-l-4 ${KIND_EDGE[kind]}`} />
          {KIND_LABEL[kind]}
        </span>
      ))}
      <span className="flex items-center gap-1.5">
        <span aria-hidden="true" className="h-3 w-3 border border-dashed border-status-gold" />
        Could not be covered
      </span>
      <span>Covered first, in that order.</span>
    </div>
  );
}

/** Each pilot's flying in the proposal against what 135.265 leaves them,
 *  as the demo's flight-time bars. */
function FlightTime({ pilots }: { pilots: BuildPilotRow[] }) {
  const rows = [...pilots].sort((a, b) => a.pilot.full_name.localeCompare(b.pilot.full_name));
  return (
    <section aria-label="Pilot flight time" className="border border-border bg-card px-4 py-3">
      <h2 className="eyebrow mb-3">Pilot flight time</h2>
      <ul className="space-y-1.5">
        {rows.map((p) => {
          const limit = p.minutes_left ?? 8 * 60;
          const share = limit > 0 ? Math.min(100, (p.minutes / limit) * 100) : 0;
          return (
            <li key={p.pilot.id} className="grid grid-cols-[9rem_minmax(0,1fr)_6.5rem] items-center gap-2 text-xs">
              <span className={`truncate ${p.available ? "text-foreground" : "text-muted-foreground line-through"}`}>
                {p.pilot.full_name}
              </span>
              <span className="relative h-2.5 bg-muted" aria-hidden="true">
                {p.available ? <span className="absolute inset-y-0 left-0 bg-status-blue" style={{ width: `${share}%` }} /> : null}
              </span>
              <span className="text-right text-muted-foreground">
                {!p.available ? "out" : limit === 0 ? "no hours left" : `${hours(p.minutes)} / ${hours(limit)}`}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function HowItWorks() {
  return (
    <section aria-label="How this works" className="border border-border bg-card px-4 py-3 text-xs text-muted-foreground">
      <h2 className="eyebrow mb-3">How this works</h2>
      <p>
        Each proposal is worked out by <span className="text-foreground">Google OR-Tools</span>{" "}
        from the day&apos;s own records, again each time you change something. It keeps to:
      </p>
      <ul className="mt-2 list-disc space-y-1 pl-4">
        <li>One PIC and one aircraft of the flight&apos;s type for each flight</li>
        <li>
          Only pilots release would take on that flight: currency for its passengers, night and IFR, their standing on
          the type, any override on record, and 10 hours&apos; rest
        </li>
        <li>Each pilot and aircraft leaving from where they are, with 30 minutes between flights</li>
        <li>The company&apos;s longest duty day, and the flight time 14 CFR 135.265 leaves each pilot</li>
        <li>Released and flown flights keep their crew, aircraft and times</li>
        <li>
          Each flight at its time, or, when you let it move, at a time in its window, in 5-minute steps: by day for a
          pilot without night currency, and at its stop by any deadline you set
        </li>
      </ul>
      <p className="mt-2">
        When there aren&apos;t enough pilots or aircraft, it covers{" "}
        <span className="text-foreground">medical, then mail, passengers and freight</span>, moves as few flights as
        little as it can, keeps the current assignments where it can, then evens out the pilots&apos; days.
      </p>
      <p className="mt-2">
        It proposes; dispatch decides. Nothing changes until you apply it, and release still checks every flight.
      </p>
    </section>
  );
}

function Stat({ label, value, warn = false }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className="min-w-[9rem] border border-border bg-card px-4 py-2.5">
      <div className={`text-xl font-semibold ${warn ? "text-status-gold" : "text-foreground"}`}>{value}</div>
      <div className="text-xs text-muted-foreground">{label}</div>
    </div>
  );
}

function Toggles({
  title,
  items,
  outLabel,
  inLabel,
  disabled,
  onToggle,
}: {
  title: string;
  items: { id: string; name: string; sub: string | null; out: boolean }[];
  outLabel: string;
  inLabel: string;
  disabled: boolean;
  onToggle: (id: string) => void;
}) {
  return (
    <section aria-label={title}>
      <h2 className="eyebrow mb-2">{title}</h2>
      {items.length === 0 ? <p className="text-sm text-muted-foreground">None.</p> : null}
      <ul className="space-y-1.5">
        {items.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              aria-pressed={item.out}
              disabled={disabled}
              onClick={() => onToggle(item.id)}
              className="flex w-full items-center justify-between gap-2 border border-border bg-card px-3 py-2 text-left hover:border-primary/40 disabled:opacity-60"
            >
              <span className="min-w-0">
                <span className={`block truncate text-sm ${item.out ? "text-muted-foreground line-through" : "text-foreground"}`}>
                  {item.name}
                </span>
                {item.sub ? <span className="block truncate text-xs text-muted-foreground">{item.sub}</span> : null}
              </span>
              <span className={`shrink-0 text-[0.68rem] font-semibold ${item.out ? "text-status-red" : "text-status-green"}`}>
                {item.out ? outLabel : inLabel}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Timeline({ result, zone, date }: { result: BuildScheduleResponse; zone: string; date: string }) {
  const span = hourSpan(result.flights, zone, date);
  const ticks = Array.from({ length: span[1] - span[0] + 1 }, (_, i) => span[0] + i);
  const uncovered = lanes(
    result.flights.filter((f) => f.outcome === "uncovered"),
    zone,
    date,
  );
  const laneCount = Math.max(1, ...uncovered.map((u) => u.lane + 1));
  const grid = ticks.map((h) => (
    <div
      key={h}
      aria-hidden="true"
      className="absolute inset-y-0 w-px bg-border"
      style={{ left: `${((h - span[0]) / (span[1] - span[0])) * 100}%` }}
    />
  ));

  return (
    <section aria-label="The day by aircraft" className="overflow-x-auto border border-border bg-card">
      <div className="min-w-[48rem] py-2">
        <div className="grid grid-cols-[7.5rem_minmax(0,1fr)]">
          <div />
          <div className="relative h-5">
            {ticks.slice(0, -1).map((h) => (
              <span
                key={h}
                className="absolute -translate-x-1/2 text-[0.68rem] text-muted-foreground"
                style={{ left: `${((h - span[0]) / (span[1] - span[0])) * 100}%` }}
              >
                {String(h % 24).padStart(2, "0")}:00
              </span>
            ))}
          </div>
        </div>
        {[...result.aircraft].sort((a, b) => a.aircraft.tail_number.localeCompare(b.aircraft.tail_number)).map((row) => {
          const flights = result.flights.filter((f) => f.proposed_aircraft?.id === row.aircraft.id);
          return (
            <div key={row.aircraft.id} className="grid grid-cols-[7.5rem_minmax(0,1fr)] border-t border-border">
              <div className="px-3 py-2">
                <div className={`text-sm font-semibold ${row.available ? "text-foreground" : "text-muted-foreground line-through"}`}>
                  {row.aircraft.tail_number}
                </div>
                <div className="truncate text-[0.68rem] text-muted-foreground">
                  {row.note ?? row.aircraft.airframe_type?.toUpperCase() ?? ""}
                </div>
              </div>
              <div className="relative" style={{ height: ROW_PX }}>
                {grid}
                {flights.map((f) => (
                  <Bar key={f.flight_id} flight={f} zone={zone} date={date} span={span} top={6} />
                ))}
              </div>
            </div>
          );
        })}
        <div className="grid grid-cols-[7.5rem_minmax(0,1fr)] border-t border-border">
          <div className="px-3 py-2">
            <div className="text-sm font-semibold text-status-gold">Uncovered</div>
            <div className="text-[0.68rem] text-muted-foreground">
              {uncovered.length} flight{uncovered.length === 1 ? "" : "s"}
            </div>
          </div>
          <div className="relative" style={{ height: laneCount * ROW_PX }}>
            {grid}
            {uncovered.map(({ flight, lane }) => (
              <Bar key={flight.flight_id} flight={flight} zone={zone} date={date} span={span} top={6 + lane * ROW_PX} />
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

function Bar({
  flight,
  zone,
  date,
  span,
  top,
}: {
  flight: BuildFlightRow;
  zone: string;
  date: string;
  span: [number, number];
  top: number;
}) {
  const { left, width } = place(flight, zone, date, span);
  const uncovered = flight.outcome === "uncovered";
  const who = uncovered ? `${KIND_LABEL[flight.kind]} · uncovered` : (flight.proposed_pic?.full_name ?? "No PIC");
  const route = flight.route.replace(/ → /g, "–");
  const title = [
    `${flight.flight_number} ${flight.route}`,
    `${localClock(flight.proposed_departs_at, zone)} to ${localClock(flight.proposed_arrives_at, zone)} · ${KIND_LABEL[flight.kind]}`,
    flight.moved_minutes !== 0 ? `Moved ${shiftLabel(flight.moved_minutes)}, from ${clockOf(flight.departs_at, zone)}` : null,
    uncovered ? flight.reason : `${flight.proposed_pic?.full_name ?? ""} on ${flight.proposed_aircraft?.tail_number ?? ""}`,
  ]
    .filter(Boolean)
    .join("\n");
  return (
    <div
      title={title}
      className={`absolute overflow-hidden whitespace-nowrap border-l-4 px-1.5 py-0.5 text-[0.68rem] leading-tight text-foreground ${
        uncovered ? "border border-dashed border-status-gold bg-card" : KIND_EDGE[flight.kind]
      }`}
      style={{ left: `${left}%`, width: `${width}%`, top, height: ROW_PX - 12 }}
    >
      <span className="block truncate font-semibold">
        {who}
        {flight.outcome === "changed" || flight.outcome === "assigned" ? (
          <span className="font-normal text-muted-foreground"> · {OUTCOME_LABEL[flight.outcome].toLowerCase()}</span>
        ) : null}
        {flight.moved_minutes !== 0 ? <span className="font-normal text-status-blue"> · moved</span> : null}
      </span>
      <span className="block truncate">
        {flight.flight_number} {route}
      </span>
    </div>
  );
}

function FlightTable({
  rows,
  zone,
  ticked,
  medical,
  windows,
  deadlines,
  editing,
  disabled,
  onTick,
  onMedical,
  onEdit,
  onTimes,
}: {
  rows: BuildFlightRow[];
  zone: string;
  ticked: ReadonlySet<string>;
  medical: ReadonlySet<string>;
  windows: Readonly<Record<string, WindowInput>>;
  deadlines: Readonly<Record<string, DeadlineInput>>;
  editing: string | null;
  disabled: boolean;
  onTick: (id: string) => void;
  onMedical: (id: string) => void;
  onEdit: (id: string) => void;
  onTimes: (id: string, window: WindowInput | null, deadline: DeadlineInput | null) => void;
}) {
  return (
    <section aria-label="Flights" className="overflow-x-auto border border-border bg-card">
      <table className="w-full min-w-[56rem] text-sm">
        <thead>
          <tr className="border-b border-border text-left text-xs text-muted-foreground">
            <th className="px-3 py-2 font-medium">Apply</th>
            <th className="px-3 py-2 font-medium">Departs</th>
            <th className="px-3 py-2 font-medium">Flight</th>
            <th className="px-3 py-2 font-medium">Carries</th>
            <th className="px-3 py-2 font-medium">PIC</th>
            <th className="px-3 py-2 font-medium">Aircraft</th>
            <th className="px-3 py-2 font-medium">Result</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((r) => {
            const changes = r.outcome === "assigned" || r.outcome === "changed";
            const pic = r.proposed_pic?.full_name ?? "—";
            const was = r.current_pic && r.current_pic.id !== r.proposed_pic?.id ? r.current_pic.full_name : null;
            const tail = r.proposed_aircraft?.tail_number ?? "—";
            const wasTail =
              r.current_aircraft && r.current_aircraft.id !== r.proposed_aircraft?.id ? r.current_aircraft.tail_number : null;
            const own = windows[r.flight_id];
            const due = deadlines[r.flight_id];
            return (
              <Fragment key={r.flight_id}>
                <tr className="align-top">
                  <td className="px-3 py-2">
                    {changes ? (
                      <input
                        type="checkbox"
                        aria-label={`Apply ${r.flight_number}`}
                        checked={ticked.has(r.flight_id)}
                        disabled={disabled}
                        onChange={() => onTick(r.flight_id)}
                      />
                    ) : null}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2">
                    <span className="text-foreground">{localClock(r.proposed_departs_at, zone)}</span>
                    {r.moved_minutes !== 0 ? (
                      <span className="block text-xs text-status-blue">
                        {shiftLabel(r.moved_minutes)}, was {clockOf(r.departs_at, zone)}
                      </span>
                    ) : null}
                    {own ? (
                      <span className="block text-xs text-muted-foreground">
                        may leave {own.earliest}–{own.latest}
                      </span>
                    ) : null}
                    {due ? (
                      <span className="block text-xs text-muted-foreground">
                        at {due.stop} by {due.by}
                      </span>
                    ) : null}
                    {r.outcome !== "fixed" ? (
                      <button
                        type="button"
                        aria-expanded={editing === r.flight_id}
                        disabled={disabled}
                        onClick={() => onEdit(r.flight_id)}
                        className="block text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground disabled:opacity-60"
                      >
                        {own || due ? "Change window" : "Set window"}
                      </button>
                    ) : null}
                  </td>
                  <td className="px-3 py-2">
                    <span className="font-semibold text-foreground">{r.flight_number}</span>
                    <span className="block text-xs text-muted-foreground">{r.route}</span>
                  </td>
                  <td className="px-3 py-2">
                    <span className="text-foreground">{KIND_LABEL[r.kind]}</span>
                    {r.outcome !== "fixed" ? (
                      <button
                        type="button"
                        aria-pressed={medical.has(r.flight_id)}
                        disabled={disabled}
                        onClick={() => onMedical(r.flight_id)}
                        className="block text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground disabled:opacity-60"
                      >
                        {medical.has(r.flight_id) ? "Not medical" : "Mark medical"}
                      </button>
                    ) : null}
                  </td>
                  <td className="px-3 py-2">
                    <span className="text-foreground">{pic}</span>
                    {was ? <span className="block text-xs text-muted-foreground">was {was}</span> : null}
                  </td>
                  <td className="px-3 py-2">
                    <span className="text-foreground">{tail}</span>
                    {wasTail ? <span className="block text-xs text-muted-foreground">was {wasTail}</span> : null}
                  </td>
                  <td className="px-3 py-2">
                    <span className={r.outcome === "uncovered" ? "font-semibold text-status-gold" : "text-foreground"}>
                      {OUTCOME_LABEL[r.outcome]}
                    </span>
                    {r.reason ? <span className="block max-w-md text-xs text-muted-foreground">{r.reason}</span> : null}
                  </td>
                </tr>
                {editing === r.flight_id ? (
                  <tr>
                    <td colSpan={7} className="bg-muted/60 px-3 py-3">
                      <TimesEditor
                        row={r}
                        zone={zone}
                        window={own ?? null}
                        deadline={due ?? null}
                        disabled={disabled}
                        onUse={(window, deadline) => onTimes(r.flight_id, window, deadline)}
                        onCancel={() => onEdit(r.flight_id)}
                      />
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            );
          })}
          {rows.length === 0 ? (
            <tr>
              <td colSpan={7} className="px-3 py-6 text-center text-sm text-muted-foreground">
                No flights on this day.
              </td>
            </tr>
          ) : null}
        </tbody>
      </table>
    </section>
  );
}

/** A flight's own window (when it may leave) and a deadline at one of its
 *  stops, on the company's clock; the day is built again with them. */
function TimesEditor({
  row,
  zone,
  window,
  deadline,
  disabled,
  onUse,
  onCancel,
}: {
  row: BuildFlightRow;
  zone: string;
  window: WindowInput | null;
  deadline: DeadlineInput | null;
  disabled: boolean;
  onUse: (window: WindowInput | null, deadline: DeadlineInput | null) => void;
  onCancel: () => void;
}) {
  const [start] = useState(() => window ?? defaultWindow(row, zone));
  const [earliest, setEarliest] = useState(start.earliest);
  const [latest, setLatest] = useState(start.latest);
  const [stop, setStop] = useState(deadline?.stop ?? "");
  const [by, setBy] = useState(deadline?.by ?? "");
  const [problem, setProblem] = useState<string | null>(null);
  const name = row.flight_number;
  return (
    <form
      aria-label={`Window for ${name}`}
      method="post"
      onSubmit={(e) => {
        e.preventDefault();
        const w = { earliest, latest };
        const d = { stop, by };
        const why = timesProblem(w, d);
        setProblem(why);
        if (!why) onUse(w.earliest ? w : null, d.stop ? d : null);
      }}
      className="flex flex-wrap items-end gap-x-6 gap-y-3 text-sm"
    >
      <fieldset className="flex items-center gap-2">
        <legend className="field-label">May leave between</legend>
        <input
          type="time"
          step={300}
          value={earliest}
          onChange={(e) => setEarliest(e.target.value)}
          aria-label={`${name} earliest departure`}
          className="ff-input px-3 py-1.5 text-sm"
        />
        <span className="text-muted-foreground">and</span>
        <input
          type="time"
          step={300}
          value={latest}
          onChange={(e) => setLatest(e.target.value)}
          aria-label={`${name} latest departure`}
          className="ff-input px-3 py-1.5 text-sm"
        />
      </fieldset>
      <fieldset className="flex items-center gap-2">
        <legend className="field-label">Must land at</legend>
        <select
          value={stop}
          onChange={(e) => setStop(e.target.value)}
          aria-label={`${name} deadline stop`}
          className="ff-input px-3 py-1.5 text-sm"
        >
          <option value="">No deadline</option>
          {stopsOf(row.route).map((ident) => (
            <option key={ident} value={ident}>
              {ident}
            </option>
          ))}
        </select>
        <span className="text-muted-foreground">by</span>
        <input
          type="time"
          step={300}
          value={by}
          onChange={(e) => setBy(e.target.value)}
          aria-label={`${name} deadline`}
          className="ff-input px-3 py-1.5 text-sm"
        />
      </fieldset>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className={buttonSolid} disabled={disabled}>
          Build with these
        </button>
        <button type="button" className={buttonOutline} disabled={disabled} onClick={() => onUse(null, null)}>
          Clear
        </button>
        <button type="button" className={linkCaps} onClick={onCancel}>
          Cancel
        </button>
      </div>
      {problem ? (
        <p role="alert" className="basis-full text-xs text-status-red">
          {problem}
        </p>
      ) : null}
      <p className="basis-full text-xs text-muted-foreground">
        {`Times on the company's clock (${zoneAbbreviation(zone, new Date(row.departs_at))}). Empty times: no window of its own.`}
      </p>
    </form>
  );
}
