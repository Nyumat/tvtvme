import { AuthDotField } from "@/components/auth/auth-dot-field";
import { AuthWatchlistPreview } from "@/components/auth/auth-watchlist-preview";
import { BrandLogo } from "@/components/brand-logo";
import type { ReactNode } from "react";

type AuthShellProps = {
  children: ReactNode;
  title: string;
  description?: string;
};

export function AuthShell({ children, title, description }: AuthShellProps) {
  return (
    <main className="relative min-h-screen overflow-hidden bg-black text-white">
      <div className="absolute inset-0">
        <AuthDotField />
        <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(90deg,rgba(0,0,0,0.32)_0%,rgba(0,0,0,0.08)_46%,rgba(0,0,0,0.24)_100%)]" />
      </div>

      <div className="relative z-10 mx-auto grid min-h-screen w-full max-w-6xl grid-cols-1 items-center gap-8 px-5 pb-8 pt-20 sm:px-8 lg:grid-cols-[1.05fr_0.95fr] lg:px-10 lg:pb-10 lg:pt-16">
        <section className="hidden max-w-xl lg:block">
          <BrandLogo placement="auth" />

          <h1 className="max-w-lg text-5xl font-semibold leading-[1.02] tracking-tight text-white">
            {title}
          </h1>
          {description ? (
            <p className="mt-5 max-w-md text-base leading-7 text-zinc-300">
              {description}
            </p>
          ) : null}

          <AuthWatchlistPreview />
        </section>

        <section className="mx-auto w-full max-w-[29rem]">
          <BrandLogo placement="auth-compact" />
          {children}
        </section>
      </div>
    </main>
  );
}
