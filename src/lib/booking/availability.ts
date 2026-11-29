/**
 * SLOT AVAILABILITY – the pure "maths" part (no database here).
 *
 * The question we answer: "If a booking for these services starts at time T,
 * which staff member does each service, and is everyone actually free?"
 *
 * A slot is available only if EVERY service in the booking:
 *   1. fits completely inside one of its staff member's working-hours windows,
 *   2. doesn't overlap anything that staff member is already busy with
 *      (other bookings, group classes they teach, time off),
 *   3. respects the business's rules (minimum notice, how far ahead).
 *
 * Multi-service bookings (the engine supports them; the screens use one) run back-to-back:
 * the second service starts when the first ends. Each service can be done by
 * a different person; we prefer the same person if they're free and able.
 *
 * Keeping this file free of database code means we can test every rule quickly.
 */

/** A span of time [start, end) in UTC milliseconds. "end" is not included. */
export interface Interval {
  start: number;
  end: number;
}

/** Everything we know about one staff member on one day. */
export interface ResourceDay {
  resourceId: string;
  /** Working-hours windows for that day, already converted to UTC. */
  windows: Interval[];
  /** Times the person is NOT free: bookings, classes they teach, time off. */
  busy: Interval[];
}

/** One service the customer wants, and who is allowed to do it. */
export interface ServiceRequest {
  serviceId: string;
  durationMinutes: number;
  /** Staff who may do this service, in order of preference (best first). */
  candidates: string[];
}

export interface PlannedItem {
  serviceId: string;
  resourceId: string;
  startsAt: Date;
  endsAt: Date;
}

export interface Slot {
  startsAt: Date;
  endsAt: Date;
  items: PlannedItem[];
}

const MINUTE = 60_000;

export const overlaps = (a: Interval, b: Interval) => a.start < b.end && b.start < a.end;
const inside = (inner: Interval, outer: Interval) =>
  inner.start >= outer.start && inner.end <= outer.end;

/** Is this person free (working AND not busy) for the whole interval? */
export function isFree(day: ResourceDay | undefined, span: Interval): boolean {
  if (!day) return false;
  if (!day.windows.some((w) => inside(span, w))) return false;
  return !day.busy.some((b) => overlaps(b, span));
}

/**
 * Try to plan a booking that starts at `start`.
 * Returns the planned items (who does what, when) or null if impossible.
 */
export function planAt(
  start: Date,
  requests: ServiceRequest[],
  days: Map<string, ResourceDay>,
): PlannedItem[] | null {
  if (requests.length === 0) return null;
  const items: PlannedItem[] = [];
  let cursor = start.getTime();
  let previous: string | undefined;

  for (const req of requests) {
    const span = { start: cursor, end: cursor + req.durationMinutes * MINUTE };
    // Prefer whoever did the previous service (customer stays with one person).
    const order =
      previous && req.candidates.includes(previous)
        ? [previous, ...req.candidates.filter((c) => c !== previous)]
        : req.candidates;
    const chosen = order.find((resourceId) => isFree(days.get(resourceId), span));
    if (!chosen) return null;

    items.push({
      serviceId: req.serviceId,
      resourceId: chosen,
      startsAt: new Date(span.start),
      endsAt: new Date(span.end),
    });
    previous = chosen;
    cursor = span.end;
  }
  return items;
}

export interface SlotRules {
  /** Candidate start times are multiples of this many minutes after local midnight. */
  stepMinutes: number;
  /** UTC moment of local midnight for the day we're looking at. */
  dayStart: Date;
  /** Nothing may start before this moment (now + minimum notice). */
  earliestStart: Date;
}

/** All start times on one day where the whole booking fits. */
export function computeSlots(
  requests: ServiceRequest[],
  days: Map<string, ResourceDay>,
  rules: SlotRules,
): Slot[] {
  const slots: Slot[] = [];
  const step = Math.max(5, rules.stepMinutes) * MINUTE;
  const dayStartMs = rules.dayStart.getTime();
  const dayEndMs = dayStartMs + 24 * 60 * MINUTE;

  for (let t = dayStartMs; t < dayEndMs; t += step) {
    if (t < rules.earliestStart.getTime()) continue;
    const items = planAt(new Date(t), requests, days);
    if (items) {
      slots.push({ startsAt: items[0].startsAt, endsAt: items[items.length - 1].endsAt, items });
    }
  }
  return slots;
}
