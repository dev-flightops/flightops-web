import Link from "next/link";

import { auth } from "@/auth";
import { linkCaps } from "@/components/ff/controls";
import { PageHeader } from "@/components/ff/page-header";
import { LoadFailedNotice } from "@/components/ff/setup-notice";
import { loadZoneTable } from "@/lib/api/auth";
import { ApiError } from "@/lib/api/client";
import { buildSchedule, type BuildScheduleResponse } from "@/lib/api/schedule-builder";
import { localDate, localDay } from "@/lib/format/local-time";
import { DISPATCH_WRITERS, hasAnyRole } from "@/lib/roles";

import { ScheduleBuilder } from "./builder";

/**
 * /schedule/build — Build schedule.
 *
 * A proposed PIC and aircraft for each of the day's flights that isn't
 * released yet, from the release gate's own checks: who may fly what, each
 * pilot and aircraft on one chain of flights from where they are, the
 * turn, the duty day and the 135.265 hours; medical, mail, passengers and
 * freight first. Take pilots or aircraft out (sick, down for maintenance),
 * mark a flight medical, or let the times move (every flight some way
 * either side, or one in its own window with a deadline at a stop; VFR
 * pistons by daylight) and the day is built again. Nothing changes until
 * dispatch applies it, and release still checks every flight.
 */
export default async function BuildSchedulePage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string }>;
}) {
  const { date: dateParam } = await searchParams;
  const zones = await loadZoneTable();
  const date = dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : localDay(zones.fallback);
  const canEdit = hasAnyRole((await auth())?.roles ?? [], DISPATCH_WRITERS);
  const day = localDate(`${date}T12:00:00Z`, "UTC", { withYear: true });

  let result: BuildScheduleResponse | null = null;
  let loadError: string | null = null;
  if (canEdit) {
    try {
      result = await buildSchedule({ date });
    } catch (err) {
      loadError =
        err instanceof ApiError && err.status === 401
          ? "Your session expired — please sign in again."
          : "The schedule builder didn't answer. Try again in a moment.";
    }
  }

  return (
    <div className="mx-auto max-w-[100rem] px-4 py-8 sm:px-6">
      <PageHeader
        eyebrow="Schedule"
        title="Build schedule"
        description={`A proposed PIC and aircraft for each flight on ${day}, and a new time where you let one move. Nothing changes until you apply it, and release still checks every flight.`}
        actions={
          <Link href={`/schedule?date=${date}`} className={linkCaps}>
            Back to the schedule
          </Link>
        }
      />
      {!canEdit ? (
        <p className="mt-6 border border-border bg-card px-5 py-4 text-sm text-muted-foreground">
          Only dispatch can build a schedule.
        </p>
      ) : loadError || !result ? (
        <LoadFailedNotice what={["the proposed schedule"]} meaning={loadError ?? undefined} className="mt-6" />
      ) : (
        <ScheduleBuilder date={date} zone={zones.fallback} initial={result} />
      )}
    </div>
  );
}
