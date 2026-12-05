"use client";

import {
  getDevelopmentAccounts,
  switchDevelopmentAccount,
} from "@/app/actions/development-account";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { ProfileAvatar } from "@/components/user/profile-avatar";
import { isLoopbackHostname } from "@/lib/auth/local-development";
import { ArrowRight, LoaderCircle } from "lucide-react";
import { useSession } from "next-auth/react";
import { useActionState, useEffect, useState } from "react";

export function DevelopmentAccountSwitcher() {
  const { data: session } = useSession();
  const [local, setLocal] = useState(false);
  const [accounts, setAccounts] = useState<
    Awaited<ReturnType<typeof getDevelopmentAccounts>>
  >([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [state, action, pending] = useActionState(switchDevelopmentAccount, {
    error: null,
    success: false,
  });

  useEffect(() => {
    if (!isLoopbackHostname(window.location.hostname)) return;
    setLocal(true);
    let cancelled = false;
    getDevelopmentAccounts().then(
      (result) => {
        if (!cancelled) setAccounts(result);
      },
      () => {
        if (!cancelled)
          setLoadError(
            "Could not load avatars. You can still enter a username or email.",
          );
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    // A full navigation clears account-scoped client caches and session state.
    if (state.success) window.location.assign("/settings");
  }, [state.success]);

  if (!local) return null;
  const error = state.error ?? loadError;

  return (
    <section
      aria-label="Development account switcher"
      className="border-t border-white/10 px-4 py-3 md:px-6"
    >
      <form
        action={action}
        className="flex min-w-0 flex-wrap items-center gap-2"
      >
        <span className="shrink-0 text-[10px] font-semibold tracking-wide text-zinc-500">
          DEV
        </span>
        <TooltipProvider delayDuration={200}>
          <div className="flex min-w-0 items-center gap-1 overflow-x-auto py-0.5">
            {accounts.map((account) => {
              const label = account.name || "Unnamed user";
              const email = account.email || "No email";
              return (
                <Tooltip key={account.id}>
                  <TooltipTrigger asChild>
                    <button
                      type="submit"
                      name="userId"
                      value={account.id}
                      aria-label={
                        account.email
                          ? `Sign in as ${label}, ${account.email}`
                          : `Sign in as ${label}`
                      }
                      aria-pressed={session?.user.id === account.id}
                      disabled={pending}
                      className="flex size-6 shrink-0 items-center justify-center rounded-full opacity-80 hover:opacity-100 focus-visible:outline-2 focus-visible:outline-sky-300 aria-pressed:opacity-100 aria-pressed:ring-1 aria-pressed:ring-sky-300 disabled:opacity-40"
                    >
                      <ProfileAvatar
                        image={account.image}
                        name={account.name}
                        email={account.email}
                        size={20}
                      />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent
                    side="top"
                    className="border-white/15 bg-zinc-950 px-2.5 py-1.5 text-left shadow-lg"
                  >
                    <span className="block text-xs font-medium leading-4 text-white">
                      {label}
                    </span>
                    <span className="block text-[11px] leading-4 text-zinc-400">
                      {email}
                    </span>
                  </TooltipContent>
                </Tooltip>
              );
            })}
          </div>
        </TooltipProvider>
        <div className="flex shrink-0 items-center border-l border-white/15 pl-2">
          <input
            name="username"
            aria-label="Username or email to sign in as"
            placeholder="Username or email"
            autoComplete="off"
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                // Avoid the browser implicitly choosing the first avatar button.
                event.currentTarget.form?.requestSubmit();
              }
            }}
            maxLength={254}
            disabled={pending}
            className="h-6 w-48 bg-transparent px-1 text-xs text-white placeholder:text-zinc-500 focus-visible:outline-2 focus-visible:outline-sky-300 disabled:opacity-40"
          />
          <button
            type="submit"
            disabled={pending}
            aria-label="Sign in as username or email"
            className="flex size-6 items-center justify-center rounded-sm hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-sky-300 disabled:opacity-40"
          >
            {pending ? (
              <LoaderCircle
                aria-hidden
                className="size-3.5 motion-safe:animate-spin"
              />
            ) : (
              <ArrowRight aria-hidden className="size-3.5" />
            )}
          </button>
        </div>
      </form>
      {pending ? (
        <span role="status" className="sr-only">
          Switching accounts…
        </span>
      ) : null}
      {error ? (
        <p role="alert" className="mt-1.5 text-xs text-red-300">
          {error}
        </p>
      ) : null}
    </section>
  );
}
