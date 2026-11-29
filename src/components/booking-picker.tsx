"use client";
/**
 * Service -> staff -> day -> time picker, shared by "New booking" and
 * "Change booking". It asks the server for genuinely free times whenever
 * the choice changes, and reports the selected slot to its parent.
 */
import { useRef, useState, useTransition } from "react";
import type { Catalog } from "@/lib/dashboard/queries";
import { addDays, type LocalDate } from "@/lib/time";
import { Label, Spinner, inputClass } from "./ui";

/** One free start time, as sent from the server. */
export interface SlotOption {
  startsAt: string; // ISO string (UTC)
  label: string; // "3:30 PM"
  staff: string[]; // resource ids, one per service
}

export type SlotResult = { ok: true; data: SlotOption[] } | { ok: false; error: string };

/** How the picker asks the server for free times (staff and public pages use different rules). */
export type FetchSlots = (input: {
  items: { serviceId: string; resourceId: string | null }[];
  date: string;
  ignoreBookingId?: string;
}) => Promise<SlotResult>;

export interface PickerSelection {
  items: { serviceId: string; resourceId: string | null }[];
  startsAt: string;
  label: string;
}

interface Props {
  catalog: Pick<Catalog, "services" | "resources">;
  fetchSlots: FetchSlots;
  /** Last date that can be chosen (online booking window). */
  maxDate?: LocalDate;
  allowMultipleServices: boolean;
  today: LocalDate;
  initialDate: LocalDate;
  initialServiceIds?: string[];
  initialStaffId?: string | null;
  ignoreBookingId?: string;
  /** Free times for the initial choice, worked out by the server page (editing a booking). */
  initialSlots?: SlotOption[];
  /** Show the services as fixed text (customer rescheduling: same services, new time). */
  lockServices?: boolean;
  onChange: (selection: PickerSelection | null) => void;
}

const MAX_SERVICES = 5;

export function BookingPicker(props: Props) {
  const { catalog, allowMultipleServices, today, ignoreBookingId, onChange, fetchSlots, maxDate } = props;
  // Classes are booked from the Classes screen, so only appointment services here.
  const services = catalog.services.filter((s) => s.kind === "appointment");

  const [serviceIds, setServiceIds] = useState<string[]>(props.initialServiceIds ?? []);
  const [staffId, setStaffId] = useState<string | null>(props.initialStaffId ?? null);
  const [date, setDate] = useState<LocalDate>(props.initialDate);
  const [slots, setSlots] = useState<SlotOption[] | null>(props.initialSlots ?? null);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, startLoading] = useTransition();
  const requestId = useRef(0);

  // Staff who can do at least one chosen service.
  const staffOptions = catalog.resources.filter((r) =>
    serviceIds.length === 0 ? false : serviceIds.some((id) => services.find((s) => s.id === id)?.resourceIds.includes(r.id)),
  );

  const itemsFor = (ids: string[], staff: string | null) =>
    ids.map((serviceId) => {
      const svc = services.find((s) => s.id === serviceId);
      return { serviceId, resourceId: staff && svc?.resourceIds.includes(staff) ? staff : null };
    });

  /** Ask the server for free times. Ignores answers to older requests. */
  function loadSlots(ids: string[], staff: string | null, day: LocalDate) {
    setSelected(null);
    onChange(null);
    if (ids.length === 0) {
      setSlots(null);
      return;
    }
    const id = ++requestId.current;
    setError(null);
    startLoading(async () => {
      const result = await fetchSlots({ items: itemsFor(ids, staff), date: day, ignoreBookingId });
      if (id !== requestId.current) return; // a newer request is on its way
      if (result.ok) setSlots(result.data);
      else {
        setSlots([]);
        setError(result.error);
      }
    });
  }

  function toggleService(id: string) {
    let next: string[];
    if (!allowMultipleServices) next = serviceIds[0] === id ? [] : [id];
    else if (serviceIds.includes(id)) next = serviceIds.filter((s) => s !== id);
    else next = serviceIds.length >= MAX_SERVICES ? serviceIds : [...serviceIds, id];
    // Keep the chosen staff member only if they can still do something.
    const stillValid = staffId && next.some((sid) => services.find((s) => s.id === sid)?.resourceIds.includes(staffId));
    const nextStaff = stillValid ? staffId : null;
    setServiceIds(next);
    setStaffId(nextStaff);
    loadSlots(next, nextStaff, date);
  }

  function chooseStaff(id: string | null) {
    setStaffId(id);
    loadSlots(serviceIds, id, date);
  }

  function chooseDate(day: LocalDate) {
    if (!day) return;
    setDate(day);
    loadSlots(serviceIds, staffId, day);
  }

  function chooseSlot(slot: SlotOption) {
    setSelected(slot.startsAt);
    // Lock in exactly the staff the server planned for this time.
    const items = serviceIds.map((serviceId, i) => ({ serviceId, resourceId: slot.staff[i] ?? null }));
    onChange({ items, startsAt: slot.startsAt, label: slot.label });
  }

  const selectedSlot = slots?.find((s) => s.startsAt === selected);
  const staffName = (id: string) => catalog.resources.find((r) => r.id === id)?.name ?? "";
  const totalMinutes = serviceIds.reduce((sum, id) => sum + (services.find((s) => s.id === id)?.durationMinutes ?? 0), 0);

  return (
    <div className="space-y-5">
      {/* 1. Services */}
      {props.lockServices ? (
        <div>
          <Label>{serviceIds.length > 1 ? "Services" : "Service"}</Label>
          <p className="text-slate-800">
            {serviceIds.map((id) => services.find((x) => x.id === id)?.name).join(" + ")}{" "}
            <span className="text-slate-400">· {totalMinutes} min</span>
          </p>
        </div>
      ) : (
      <div>
        <Label>{allowMultipleServices ? "Services (tap one or more)" : "Service"}</Label>
        <div className="flex flex-wrap gap-2">
          {services.map((s) => {
            const index = serviceIds.indexOf(s.id);
            const on = index >= 0;
            return (
              <button
                key={s.id}
                type="button"
                aria-pressed={on}
                onClick={() => toggleService(s.id)}
                className={`min-h-11 rounded-lg px-3 text-left text-sm ring-1 ${
                  on ? "bg-teal-700 text-white ring-teal-700" : "bg-white text-slate-800 ring-slate-300"
                }`}
              >
                {on && allowMultipleServices && serviceIds.length > 1 && <span className="mr-1 font-bold">{index + 1}.</span>}
                {s.name} <span className={on ? "text-teal-100" : "text-slate-400"}>· {s.durationMinutes} min</span>
              </button>
            );
          })}
        </div>
        {serviceIds.length > 1 && (
          <p className="mt-2 text-xs text-slate-500">Done back-to-back in this order · {totalMinutes} min in total</p>
        )}
      </div>
      )}

      {/* 2. Staff */}
      {serviceIds.length > 0 && (
        <div>
          <Label>Staff</Label>
          <div className="flex flex-wrap gap-2">
            <Chip on={staffId === null} onClick={() => chooseStaff(null)}>
              Any available
            </Chip>
            {staffOptions.map((r) => (
              <Chip key={r.id} on={staffId === r.id} onClick={() => chooseStaff(r.id)}>
                {r.name}
              </Chip>
            ))}
          </div>
        </div>
      )}

      {/* 3. Day */}
      {serviceIds.length > 0 && (
        <div>
          <Label htmlFor="booking-date">Day</Label>
          <div className="flex flex-wrap items-center gap-2">
            <Chip on={date === today} onClick={() => chooseDate(today)}>
              Today
            </Chip>
            <Chip on={date === addDays(today, 1)} onClick={() => chooseDate(addDays(today, 1))}>
              Tomorrow
            </Chip>
            <input
              id="booking-date"
              type="date"
              min={today}
              max={maxDate}
              value={date}
              onChange={(e) => chooseDate(e.target.value)}
              className={`${inputClass} w-auto flex-1`}
            />
          </div>
        </div>
      )}

      {/* 4. Time */}
      {serviceIds.length > 0 && (
        <div>
          <Label>Time</Label>
          {loading ? (
            <p className="flex items-center gap-2 py-3 text-sm text-slate-500">
              <Spinner /> Finding free times…
            </p>
          ) : error ? (
            <p role="alert" className="text-sm text-red-700">
              {error}
            </p>
          ) : slots && slots.length === 0 ? (
            <p className="rounded-lg bg-slate-100 px-3 py-3 text-sm text-slate-600">
              No free times on this day. Try another day or staff member.
            </p>
          ) : (
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {slots?.map((slot) => (
                <button
                  key={slot.startsAt}
                  type="button"
                  aria-pressed={selected === slot.startsAt}
                  onClick={() => chooseSlot(slot)}
                  className={`min-h-11 rounded-lg text-sm font-medium ring-1 ${
                    selected === slot.startsAt ? "bg-teal-700 text-white ring-teal-700" : "bg-white text-slate-800 ring-slate-300"
                  }`}
                >
                  {slot.label}
                </button>
              ))}
            </div>
          )}
          {selectedSlot && (
            <p className="mt-2 text-sm text-slate-600">
              {selectedSlot.label} with {[...new Set(selectedSlot.staff.map(staffName))].join(" then ")}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={`min-h-11 rounded-lg px-3 text-sm font-medium ring-1 ${
        on ? "bg-teal-700 text-white ring-teal-700" : "bg-white text-slate-800 ring-slate-300"
      }`}
    >
      {children}
    </button>
  );
}
