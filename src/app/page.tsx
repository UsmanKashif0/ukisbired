import { redirect } from "next/navigation";

/** The home page simply sends staff to their dashboard (or the login page). */
export default function Home() {
  redirect("/dashboard");
}
