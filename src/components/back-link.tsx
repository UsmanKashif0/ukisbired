import Link from "next/link";

/** "‹ Settings" link at the top of sub-pages. */
export function BackLink({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} className="mb-2 inline-flex min-h-11 items-center text-sm font-medium text-teal-700">
      ‹ {label}
    </Link>
  );
}
