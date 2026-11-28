/** Shown instantly while a dashboard page loads its data. */
export default function Loading() {
  return (
    <div aria-busy="true" aria-label="Loading" className="animate-pulse space-y-3">
      <div className="h-6 w-40 rounded bg-slate-200" />
      <div className="h-4 w-24 rounded bg-slate-200" />
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="h-24 rounded-xl bg-white ring-1 ring-slate-200" />
      ))}
    </div>
  );
}
