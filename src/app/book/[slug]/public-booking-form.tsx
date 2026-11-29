"use client";
/**
 * The customer's booking form: service -> staff -> day -> time -> name & phone -> Book.
 * Shows a friendly confirmation when done.
 */
import Script from "next/script";
import { useRef, useState, useTransition } from "react";
import { BookingPicker, type PickerSelection } from "@/components/booking-picker";
import { Alert, Button, Label, Spinner, inputClass } from "@/components/ui";
import { normalizePkPhone } from "@/lib/phone";
import type { LocalDate } from "@/lib/time";
import { publicBookAction, publicSlotsAction, type BookedSummary } from "./actions";

type PublicCatalog = {
  services: { id: string; name: string; kind: "appointment" | "class"; durationMinutes: number; pricePkr: number | null; defaultCapacity: number | null; bookableOnline: boolean; resourceIds: string[] }[];
  resources: { id: string; name: string; title: string | null }[];
};

interface Props {
  slug: string;
  businessName: string;
  businessPhone: string | null;
  catalog: PublicCatalog;
  allowMultipleServices: boolean;
  today: LocalDate;
  maxDate: LocalDate;
  formToken: string;
  turnstileSiteKey: string;
}

export function PublicBookingForm(props: Props) {
  const formRef = useRef<HTMLFormElement>(null);
  const [selection, setSelection] = useState<PickerSelection | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<BookedSummary | null>(null);
  const [pickerKey, setPickerKey] = useState(0);
  const [saving, startSaving] = useTransition();

  const staffName = (id: string) => props.catalog.resources.find((r) => r.id === id)?.name ?? "";
  const serviceName = (id: string) => props.catalog.services.find((s) => s.id === id)?.name ?? "";

  function book() {
    setError(null);
    if (!selection) return setError("Please choose a time.");
    const parsedPhone = normalizePkPhone(phone);
    if (!parsedPhone.ok) return setPhoneError(parsedPhone.error);
    const form = formRef.current!;
    const honeypot = (form.elements.namedItem("company_website") as HTMLInputElement | null)?.value ?? "";
    const turnstileToken = (form.querySelector('[name="cf-turnstile-response"]') as HTMLInputElement | null)?.value;

    startSaving(async () => {
      const result = await publicBookAction(props.slug, {
        name,
        phone,
        items: selection.items,
        startsAt: selection.startsAt,
        honeypot,
        formToken: props.formToken,
        turnstileToken,
      });
      if (!result.ok) {
        setError(result.error);
        // The time may have just been taken: reload the times.
        if (/just booked|not available/i.test(result.error)) {
          setSelection(null);
          setPickerKey((k) => k + 1);
        }
        return;
      }
      setDone(result.data);
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  }

  // ---------- Confirmation ----------
  if (done && selection) {
    return (
      <div className="rounded-xl bg-white p-6 text-center shadow-sm ring-1 ring-emerald-200">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100 text-2xl text-emerald-700">✓</div>
        <h2 className="text-xl font-semibold">You&apos;re booked!</h2>
        <p className="mt-3 text-lg font-medium">
          {done.date} at {done.time}
        </p>
        <p className="mt-1 text-slate-600">
          {selection.items.map((i) => serviceName(i.serviceId)).join(" + ")} with{" "}
          {[...new Set(selection.items.map((i) => staffName(i.resourceId ?? "")))].join(" & ")}
        </p>
        <p className="mt-1 text-slate-600">{props.businessName}</p>
        <p className="mt-4 text-sm text-slate-500">
          We&apos;ll send a reminder to {phone} before your appointment.
          {props.businessPhone && (
            <>
              {" "}
              Need to change it? Call{" "}
              <a href={`tel:${props.businessPhone}`} className="font-medium text-teal-700 underline">
                {props.businessPhone}
              </a>
              .
            </>
          )}
        </p>
        <Button
          variant="secondary"
          className="mt-5"
          onClick={() => {
            setDone(null);
            setSelection(null);
            setPickerKey((k) => k + 1);
          }}
        >
          Make another booking
        </Button>
      </div>
    );
  }

  // ---------- Form ----------
  return (
    <form
      ref={formRef}
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        book();
      }}
    >
      <div className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
        <BookingPicker
          key={pickerKey}
          fetchSlots={(input) => publicSlotsAction(props.slug, input)}
          catalog={props.catalog}
          allowMultipleServices={props.allowMultipleServices}
          today={props.today}
          maxDate={props.maxDate}
          initialDate={props.today}
          onChange={setSelection}
        />
      </div>

      <div className="space-y-3 rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
        <h2 className="font-semibold">Your details</h2>
        <div>
          <Label htmlFor="pb-name">Your name</Label>
          <input id="pb-name" autoComplete="name" autoCapitalize="words" value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
        </div>
        <div>
          <Label htmlFor="pb-phone">Mobile number</Label>
          <input
            id="pb-phone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            placeholder="0300-1234567"
            value={phone}
            onChange={(e) => {
              setPhone(e.target.value);
              setPhoneError(null);
            }}
            onBlur={() => {
              const p = normalizePkPhone(phone);
              if (phone && !p.ok) setPhoneError(p.error);
            }}
            className={inputClass}
          />
          {phoneError && <p className="mt-1 text-sm text-red-700">{phoneError}</p>}
          <p className="mt-1 text-xs text-slate-500">We&apos;ll only use this for your booking and reminders.</p>
        </div>

        {/* Honeypot: hidden from people, but simple bots fill it in. */}
        <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
          <label htmlFor="company_website">Leave this empty</label>
          <input id="company_website" name="company_website" type="text" tabIndex={-1} autoComplete="off" defaultValue="" />
        </div>

        {props.turnstileSiteKey && (
          <>
            <Script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer />
            <div className="cf-turnstile" data-sitekey={props.turnstileSiteKey} />
          </>
        )}
      </div>

      {error && <Alert>{error}</Alert>}

      <div className="sticky bottom-0 -mx-4 bg-slate-50/95 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur">
        <Button type="submit" disabled={saving || !selection || name.trim().length < 2 || !phone} className="w-full text-base">
          {saving && <Spinner />}
          {saving ? "Booking…" : selection ? `Book ${selection.label}` : "Choose a time"}
        </Button>
      </div>
    </form>
  );
}
