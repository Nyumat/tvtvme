"use server";

import { signIn } from "@/auth";
import { db, users } from "@/db";
import { withDevelopmentSignIn } from "@/lib/auth/development-sign-in";
import { isLocalDevelopmentRequest } from "@/lib/auth/local-development";
import { asc } from "drizzle-orm";
import { AuthError } from "next-auth";
import { headers } from "next/headers";

export async function getDevelopmentAccounts() {
  if (!isLocalDevelopmentRequest(await headers())) return [];
  return db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      image: users.image,
    })
    .from(users)
    .orderBy(asc(users.name), asc(users.id));
}

export async function switchDevelopmentAccount(
  _previous: { error: string | null; success: boolean },
  formData: FormData,
): Promise<{ error: string | null; success: boolean }> {
  if (!isLocalDevelopmentRequest(await headers())) {
    return {
      error: "Account switching is only available on localhost in development.",
      success: false,
    };
  }
  const username = formData.get("username");
  const userId = formData.get("userId");
  const typed = typeof username === "string" ? username : "";
  const trimmed = typed.trim();
  const identifierLimit = trimmed.includes("@") ? 254 : 128;
  if (
    !(
      typeof userId === "string" &&
      userId.length > 0 &&
      userId.length <= 128
    ) &&
    !(trimmed.length > 0 && typed.length <= identifierLimit)
  ) {
    return {
      error: "Enter an existing username or email, or choose an avatar.",
      success: false,
    };
  }

  try {
    await withDevelopmentSignIn(() =>
      signIn("development", {
        username: typeof username === "string" ? username.trim() : "",
        userId: typeof userId === "string" ? userId : "",
        redirect: false,
        redirectTo: "/",
      }),
    );
    return { error: null, success: true };
  } catch (error) {
    return {
      error:
        error instanceof AuthError
          ? "No unique account found. Check the username or email, or choose an avatar."
          : "Could not switch accounts. Try again.",
      success: false,
    };
  }
}
