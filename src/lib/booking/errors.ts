/**
 * Booking errors with messages that are safe and friendly to show to
 * receptionists and customers. The `code` lets the UI react (e.g. reload slots).
 */
export type BookingErrorCode =
  | "NOT_FOUND"
  | "INVALID_INPUT"
  | "INVALID_PHONE"
  | "SERVICE_NOT_AVAILABLE"
  | "SLOT_UNAVAILABLE" // not inside working hours / staff busy / time off
  | "SLOT_TAKEN" // someone else booked it a moment ago
  | "TOO_SOON" // less than the minimum notice
  | "TOO_FAR_AHEAD"
  | "IN_THE_PAST"
  | "CLASS_FULL"
  | "CLASS_CANCELLED"
  | "ALREADY_IN_CLASS"
  | "INVALID_STATUS_CHANGE"
  | "RATE_LIMITED" // too many attempts (spam protection)
  | "BOT_CHECK_FAILED"; // the form looks like it was sent by a bot

export class BookingError extends Error {
  constructor(
    public readonly code: BookingErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "BookingError";
  }
}

export const isBookingError = (e: unknown): e is BookingError => e instanceof BookingError;
