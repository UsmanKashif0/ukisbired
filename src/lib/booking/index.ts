/**
 * The booking engine's public toolbox. Pages and API routes import from here.
 *
 *   getAvailableSlots   which start times are genuinely free on a day
 *   createBooking       new appointment (online, phone or walk-in)
 *   cancelBooking       cancel + free the slot (safe to call twice)
 *   rescheduleBooking   move to a new time atomically (also used for edits)
 *   updateBookingStatus confirmed / arrived / completed / no-show
 *   bookClassSeat       take a seat in a gym class (never over capacity)
 *   listClassSessions   classes with seats left / full
 */
export { getAvailableSlots, createBooking, cancelBooking, rescheduleBooking, updateBookingStatus, currentItemRequests } from "./bookings";
export type { Booking, BookingItem, BookingSource, BookingStatus, SlotQuery } from "./bookings";
export { bookClassSeat, listClassSessions } from "./classes";
export type { ClassSessionSummary } from "./classes";
export { BookingError, isBookingError } from "./errors";
export type { BookingErrorCode } from "./errors";
export type { Slot, PlannedItem } from "./availability";
export type { ItemRequest } from "./context";
