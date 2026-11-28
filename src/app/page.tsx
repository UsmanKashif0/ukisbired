/**
 * Home page (placeholder for Milestone 1).
 * Later this becomes the staff login screen.
 */
export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-4 px-4 py-12">
      <h1 className="text-2xl font-semibold">Bookings &amp; Reminders</h1>
      <p className="text-gray-600">
        Appointment booking and no-show reminders for clinics, salons and gyms.
      </p>
      <p className="text-sm text-gray-500">
        Setup check:{" "}
        <a className="text-blue-600 underline" href="/api/health">
          /api/health
        </a>
      </p>
    </main>
  );
}
