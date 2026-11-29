"use client";
/**
 * NEW BOOKING form – designed to take under 30 seconds:
 *   phone (name fills in for returning customers) -> service -> time -> Save.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { createBookingAction, getSlotsAction, lookupCustomerAction } from "@/app/dashboard/actions";
import { BookingPicker, type PickerSelection } from "@/components/booking-picker";
import { Alert, Button, Label, Spinner, inputClass } from "@/components/ui";
import { REPEAT_NO_SHOW_THRESHOLD } from "@/lib/format";
import type { Catalog } from "@/lib/dashboard/queries";
import { formatPkPhone, normalizePkPhone } from "@/lib/phone";
import { toLocalParts, type LocalDate } from "@/lib/time";

interface Known {
  name: string;
  noShows: number;
  optedOut: boolean;
}

export function NewBookingForm(props: {
  catalog: Catalog;
  allowMultipleServices: boolean;
  today: LocalDate;
  initialDate: LocalDate;
  timezone: string;
  isGym: boolean;
  initialCustomer?: { name: string; phone: string };
}) {
  const router = useRouter();
  const [phone, setPhone] = useState(props.initialCustomer ? formatPkPhone(props.initialCustomer.phone) : "");
  const [name, setName] = useState(props.initialCustomer?.name ?? "");
  const [known, setKnown] = useState<Known | null>(null);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [source, setSource] = useState<"phone" | "walk_in">("phone");
  const [selection, setSelection] = useState<PickerSelection | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();
  const [, startLookup] = useTransition();

  /** When the phone number looks complete, check if we know this customer. */
  function onPhoneChange(value: string) {
    setPhone(value);
    setPhoneError(null);
    const parsed = normalizePkPhone(value);
    if (!parsed.ok) {
      setKnown(null);
      return;
    }
    startLookup(async () => {
      const result = await lookupCustomerAction(value);
      if (result.ok && result.data) {
        setKnown({ name: result.data.name, noShows: result.data.noShows, optedOut: result.data.optedOut });
        setName((current) => current || result.data!.name);
      } else setKnown(null);
    });
  }

  function onPhoneBlur() {
    const parsed = normalizePkPhone(phone);
    if (phone && !parsed.ok) setPhoneError(parsed.error);
  }

  function save() {
    setError(null);
    if (!selection) return setError("Please choose a time");
    startSaving(async () => {
      const result = await createBookingAction({
        customer: { name, phone },
        items: selection.items,
        startsAt: selection.startsAt,
        source,
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      const day = toLocalParts(new Date(selection.startsAt), props.timezone).date;
      router.push(`/dashboard?date=${day}&created=${result.data.bookingId}`);
    });
  }

  const canSave = phone.trim() !== "" && name.trim() !== "" && selection !== null && !saving;

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      {/* Customer */}
      <div className="space-y-3 rounded-xl bg-white p-4 ring-1 ring-slate-200">
        <div>
          <Label htmlFor="phone">Customer phone</Label>
          <input
            id="phone"
            type="tel"
            inputMode="tel"
            autoComplete="off"
            autoFocus={!props.initialCustomer}
            placeholder="0300-1234567"
            value={phone}
            onChange={(e) => onPhoneChange(e.target.value)}
            onBlur={onPhoneBlur}
            className={inputClass}
          />
          {phoneError && <p className="mt-1 text-sm text-red-700">{phoneError}</p>}
          {known && (
            <p className="mt-2 flex flex-wrap items-center gap-2 text-sm text-slate-600">
              <span>✓ Returning customer</span>
              {known.noShows >= REPEAT_NO_SHOW_THRESHOLD && (
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">
                  ⚠ {known.noShows} no-shows before
                </span>
              )}
              {known.optedOut && <span className="text-xs text-slate-500">(doesn&apos;t want messages)</span>}
            </p>
          )}
        </div>
        <div>
          <Label htmlFor="name">Customer name</Label>
          <input
            id="name"
            autoComplete="off"
            autoCapitalize="words"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className={inputClass}
          />
        </div>
        <div className="flex gap-2">
          {(["phone", "walk_in"] as const).map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={source === s}
              onClick={() => setSource(s)}
              className={`min-h-11 flex-1 rounded-lg text-sm font-medium ring-1 ${
                source === s ? "bg-slate-800 text-white ring-slate-800" : "bg-white text-slate-700 ring-slate-300"
              }`}
            >
              {s === "phone" ? "📞 Phone call" : "🚶 Walk-in"}
            </button>
          ))}
        </div>
      </div>

      {props.isGym && (
        <p className="text-sm text-slate-500">
          Booking a group class? Use the <Link href="/dashboard/classes" className="font-medium text-teal-700 underline">Classes</Link> tab.
        </p>
      )}

      <div className="rounded-xl bg-white p-4 ring-1 ring-slate-200">
        <BookingPicker
          fetchSlots={getSlotsAction}
          catalog={props.catalog}
          allowMultipleServices={props.allowMultipleServices}
          today={props.today}
          initialDate={props.initialDate}
          onChange={setSelection}
        />
      </div>

      {error && <Alert>{error}</Alert>}

      {/* Save button stays visible above the bottom tab bar */}
      <div className="sticky bottom-16 z-10 -mx-4 bg-slate-50/95 px-4 py-3 backdrop-blur">
        <Button type="submit" disabled={!canSave} className="w-full text-base">
          {saving && <Spinner />}
          {saving ? "Saving…" : selection ? `Save booking · ${selection.label}` : "Save booking"}
        </Button>
      </div>
    </form>
  );
}
