/**
 * The booking engine's public toolbox. Pages and API routes import from here.
 *
 *   getAvailableSlots   which start times are genuinely free on a day
 *   createBooking       new appointment (online, phone or walk-in)
 *   cancelBooking       cancel + free the slot (safe to call twice)
 *   rescheduleBooking   move to a new time atomically (also used for edits)
 *   updateBookingStatus confirmed / arrived / completed / no-show
 *
 * Bookings are personal training sessions: one member with one trainer.
 */
export { getAvailableSlots, createBooking, cancelBooking, rescheduleBooking, updateBookingStatus, currentItemRequests } from "./bookings";
export type { Booking, BookingItem, BookingSource, BookingStatus, SlotQuery } from "./bookings";
export { BookingError, isBookingError } from "./errors";
export type { BookingErrorCode } from "./errors";
export type { Slot, PlannedItem } from "./availability";
export type { ItemRequest } from "./context";
