/** A friendly error from a settings change (safe to show to the owner). */
export class SettingsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SettingsError";
  }
}

export const isSettingsError = (e: unknown): e is SettingsError => e instanceof SettingsError;
