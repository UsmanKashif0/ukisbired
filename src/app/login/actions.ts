"use server";
import { redirect } from "next/navigation";
import { clientIp, setSessionCookie } from "@/lib/auth/current";
import { login } from "@/lib/auth/login";
import { getDb } from "@/lib/db/client";

export interface LoginState {
  error?: string;
  email?: string;
}

/** Called by the login form. On success, sets the cookie and opens the dashboard. */
export async function loginAction(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const email = String(formData.get("email") ?? "");
  const password = String(formData.get("password") ?? "");

  let result;
  try {
    result = await login(getDb(), { email, password, ip: await clientIp() });
  } catch (err) {
    console.error("Login failed:", err);
    return { error: "We couldn't reach the server. Please check your internet and try again.", email };
  }
  if (!result.ok) return { error: result.error, email };

  await setSessionCookie(result.token, result.expiresAt);
  redirect("/dashboard");
}
