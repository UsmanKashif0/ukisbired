import { describe, expect, it } from "vitest";
import { DEFAULT_TEMPLATES } from "@/lib/messaging/default-templates";
import { SAMPLE_VALUES, renderTemplate, templateKeyForReminder, validateTemplate } from "@/lib/messaging/templates";

describe("renderTemplate", () => {
  it("fills in every variable", () => {
    expect(renderTemplate("Hi {customer_name}, {service} with {staff} on {date} at {time}. {link}", SAMPLE_VALUES)).toBe(
      "Hi Ayesha, Personal Training with Coach Ali on Mon, 30 Nov at 4:30 PM. https://example.com/b/AbC123",
    );
  });
  it("leaves unknown {words} alone and tidies extra spaces", () => {
    expect(renderTemplate("Hi {customer_name}  {unknown}", { customer_name: "Ali" })).toBe("Hi Ali {unknown}");
  });
  it("uses an empty value for a missing variable (e.g. no business phone)", () => {
    expect(renderTemplate("Call {business_phone} now", {})).toBe("Call now");
  });
  it("default templates render without leftovers", () => {
    for (const body of Object.values(DEFAULT_TEMPLATES)) {
      const text = renderTemplate(body, SAMPLE_VALUES);
      expect(text).not.toMatch(/[{}]/);
      expect(text).toContain(SAMPLE_VALUES.link);
      expect(text.length).toBeLessThan(300); // short enough for a phone screen
    }
  });
});

describe("validateTemplate", () => {
  it("accepts the defaults", () => {
    for (const body of Object.values(DEFAULT_TEMPLATES)) expect(validateTemplate(body)).toBeNull();
  });
  it("rejects unknown variables, missing link, and bad lengths", () => {
    expect(validateTemplate("Hi {name}, tap {link}")).toMatch(/Unknown variable: \{name\}/);
    expect(validateTemplate("Hi {customer_name}, see you soon!")).toMatch(/keep \{link\}/);
    expect(validateTemplate("short")).toMatch(/too short/);
    expect(validateTemplate("x".repeat(601) + "{link}")).toMatch(/too long/);
  });
});

describe("templateKeyForReminder", () => {
  it("uses the early template for 6 hours or more", () => {
    expect(templateKeyForReminder(1440)).toBe("reminder_day_before");
    expect(templateKeyForReminder(360)).toBe("reminder_day_before");
    expect(templateKeyForReminder(120)).toBe("reminder_soon");
  });
});
