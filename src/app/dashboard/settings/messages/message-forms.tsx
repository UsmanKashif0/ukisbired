"use client";
/** Forms on the Messages settings page: sending mode, reminder times, message templates. */
import { useState } from "react";
import { resetTemplateAction, saveTemplateAction, setMessagingModeAction, setReminderTimesAction } from "@/app/dashboard/reminders/actions";
import { ActionMessage, useAction } from "@/components/use-action";
import { Button, Spinner } from "@/components/ui";
import { describeMinutes } from "@/lib/booking/rules";
import { DEFAULT_TEMPLATES } from "@/lib/messaging/default-templates";
import { MAX_TEMPLATE_LENGTH, SAMPLE_VALUES, TEMPLATE_VARIABLES, renderTemplate, validateTemplate } from "@/lib/messaging/templates";

// ---------------------------------------------------------------------------
export function ModeForm({ mode, providerName }: { mode: "click_to_send" | "automated"; providerName: string }) {
  const [value, setValue] = useState(mode);
  const { pending, message, run } = useAction();
  const options = [
    {
      key: "click_to_send" as const,
      title: "Click-to-send (free)",
      text: "Messages wait on the Messages screen. Staff tap once per customer and WhatsApp opens with the text ready.",
    },
    {
      key: "automated" as const,
      title: "Automatic",
      text: `The server sends messages by itself through a WhatsApp/SMS provider. Current provider: ${providerName}.`,
    },
  ];
  return (
    <div className="space-y-3">
      {options.map((o) => (
        <label key={o.key} className={`flex cursor-pointer gap-3 rounded-lg p-3 ring-1 ${value === o.key ? "bg-teal-50 ring-teal-400" : "ring-slate-200"}`}>
          <input type="radio" name="mode" checked={value === o.key} onChange={() => setValue(o.key)} className="mt-1 h-5 w-5 accent-teal-700" />
          <span>
            <span className="font-medium">{o.title}</span>
            <span className="block text-sm text-slate-500">{o.text}</span>
          </span>
        </label>
      ))}
      {value === "automated" && providerName.startsWith("console") && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">
          The test “console” provider only prints messages in the server log – customers won&apos;t receive them. Use click-to-send until a real
          provider is set up.
        </p>
      )}
      <ActionMessage message={message} />
      <Button disabled={pending || value === mode} onClick={() => run(() => setMessagingModeAction(value), () => "✓ Saved.")} className="w-full">
        {pending && <Spinner />} Save sending mode
      </Button>
    </div>
  );
}

// ---------------------------------------------------------------------------
export function ReminderTimesForm({ current, options, max }: { current: number[]; options: number[]; max: number }) {
  const [selected, setSelected] = useState<number[]>(current);
  const { pending, message, run } = useAction();
  const toggle = (m: number) =>
    setSelected((s) => (s.includes(m) ? s.filter((x) => x !== m) : s.length >= max ? s : [...s, m].sort((a, b) => b - a)));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {options.map((m) => (
          <button
            key={m}
            type="button"
            aria-pressed={selected.includes(m)}
            onClick={() => toggle(m)}
            className={`min-h-11 rounded-lg px-3 text-sm font-medium ring-1 ${
              selected.includes(m) ? "bg-teal-700 text-white ring-teal-700" : "bg-white text-slate-700 ring-slate-300"
            }`}
          >
            {describeMinutes(m)} before
          </button>
        ))}
      </div>
      <p className="text-xs text-slate-500">
        Choose up to {max}. {selected.length === 0 ? "No reminders will be sent." : ""} Upcoming bookings are updated straight away.
      </p>
      <ActionMessage message={message} />
      <Button
        disabled={pending}
        onClick={() => run(() => setReminderTimesAction(selected), (d) => `✓ Saved.${d.planned ? ` ${d.planned} new reminder(s) planned for upcoming bookings.` : ""}`)}
        className="w-full"
      >
        {pending && <Spinner />} Save reminder times
      </Button>
    </div>
  );
}

// ---------------------------------------------------------------------------
export function TemplateForm(props: { templateKey: string; label: string; help: string; body: string; businessName: string; businessPhone: string }) {
  const [body, setBody] = useState(props.body);
  const save = useAction();
  const reset = useAction();
  const problem = validateTemplate(body);
  const preview = renderTemplate(body, { ...SAMPLE_VALUES, business_name: props.businessName, business_phone: props.businessPhone });

  return (
    <div className="space-y-2">
      <div>
        <h3 className="font-semibold">{props.label}</h3>
        <p className="text-sm text-slate-500">{props.help}</p>
      </div>
      <textarea
        aria-label={`${props.label} text`}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        rows={4}
        maxLength={MAX_TEMPLATE_LENGTH + 50}
        className="block w-full rounded-lg border-0 px-3 py-2 text-base ring-1 ring-slate-300 focus:ring-2 focus:ring-teal-600 focus:outline-none"
      />
      <div className="flex justify-between text-xs text-slate-500">
        <span>{problem ? <span className="text-red-700">{problem}</span> : "Looks good"}</span>
        <span>
          {body.length}/{MAX_TEMPLATE_LENGTH}
        </span>
      </div>
      <div className="rounded-lg bg-emerald-50 p-3 text-sm text-slate-800 ring-1 ring-emerald-200">
        <div className="mb-1 text-xs font-medium text-emerald-800">Preview</div>
        {preview}
      </div>
      <ActionMessage message={save.message ?? reset.message} />
      <div className="flex gap-2">
        <Button disabled={save.pending || Boolean(problem) || body === props.body} onClick={() => save.run(() => saveTemplateAction(props.templateKey, body), () => "✓ Saved.")} className="flex-1">
          {save.pending && <Spinner />} Save
        </Button>
        <Button
          variant="secondary"
          disabled={reset.pending}
          onClick={() => {
            if (window.confirm("Go back to the original wording?")) {
              reset.run(
                () => resetTemplateAction(props.templateKey),
                () => {
                  setBody(DEFAULT_TEMPLATES[props.templateKey] ?? body);
                  return "✓ Back to the original wording.";
                },
              );
            }
          }}
        >
          Reset
        </Button>
      </div>
    </div>
  );
}

export function VariableHelp() {
  return (
    <p className="text-sm text-slate-500">
      Words in curly brackets are filled in automatically:{" "}
      {TEMPLATE_VARIABLES.map((v) => (
        <code key={v} className="mr-1 rounded bg-slate-100 px-1 text-xs text-slate-700">{`{${v}}`}</code>
      ))}
      . Keep <code className="rounded bg-slate-100 px-1 text-xs">{"{link}"}</code> – it&apos;s the customer&apos;s one-tap confirm/cancel link.
    </p>
  );
}
