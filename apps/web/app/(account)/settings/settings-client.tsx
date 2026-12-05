"use client";

import { useFeatureFlags } from "@/components/providers/feature-flags-provider";
import { usePasskeysEnabled } from "@/hooks/use-passkeys-enabled";
import { DevelopmentAccountSwitcher } from "@/components/auth/development-account-switcher";
import { AvatarAccentPicker } from "@/components/settings/avatar-accent-picker";
import { PasskeysPanel } from "@/components/settings/passkeys-panel";
import { MalSyncPanel } from "@/components/settings/mal-sync-panel";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ProfileAvatar } from "@/components/user/profile-avatar";
import { loginHref } from "@/lib/auth/callback-url";
import { resolveAuthSession } from "@/lib/auth/session-state";
import type { MalSyncStatusResponse } from "@/lib/mal/types";
import {
  AVATAR_PRESETS,
  AVATAR_VARIANT_LABELS,
  AVATAR_VARIANTS,
  DEFAULT_AVATAR_ACCENT,
  encodeAvatarToken,
  parseAvatarToken,
  randomAvatarSelection,
  resolveAvatarSelection,
  type AvatarPreset,
  type AvatarVariant,
} from "@/lib/user/avatar";
import { cn } from "@/lib/utils";
import {
  ChevronLeft,
  ChevronRight,
  Loader2,
  LogIn,
  LogOut,
  Shuffle,
  Trash2,
} from "lucide-react";
import type { Session } from "next-auth";
import { signOut, useSession } from "next-auth/react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

interface SettingsClientProps {
  session: Session | null;
}

export function SettingsClient({ session }: SettingsClientProps) {
  const flags = useFeatureFlags();
  const { data: clientSession, status, update: updateSession } = useSession();
  const activeSession = resolveAuthSession(clientSession, status, session);
  const isSignedIn = Boolean(activeSession?.user?.id);

  const passkeysEnabled = usePasskeysEnabled();
  const malSyncEnabled = flags?.malSync ?? true;

  const userEmail = activeSession?.user?.email ?? "";
  const userName = activeSession?.user?.name ?? "";
  const userImage = activeSession?.user?.image ?? null;

  const searchParams = useSearchParams();
  const isSetupName = searchParams.get("setup") === "name";
  const nameInputRef = useRef<HTMLInputElement>(null);

  const [displayName, setDisplayName] = useState(userName);
  const [selectedAvatarVariant, setSelectedAvatarVariant] =
    useState<AvatarVariant>("beam");
  const [selectedAvatarSeed, setSelectedAvatarSeed] = useState<AvatarPreset>(
    AVATAR_PRESETS[0],
  );
  const [selectedAvatarAccent, setSelectedAvatarAccent] = useState(
    DEFAULT_AVATAR_ACCENT,
  );
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [isDeletingAccount, setIsDeletingAccount] = useState(false);
  const [malPicture, setMalPicture] = useState<string | null>(null);
  const avatarCarouselRef = useRef<HTMLDivElement>(null);
  const scrollAvatarCarousel = (direction: 1 | -1) => {
    const el = avatarCarouselRef.current;
    if (!el) return;
    el.scrollBy({ left: direction * el.clientWidth * 0.6, behavior: "smooth" });
  };

  const handleMalStatusChange = (status: MalSyncStatusResponse | null) => {
    setMalPicture(status?.connected ? (status.malPicture ?? null) : null);
  };

  useEffect(() => {
    setDisplayName(userName);
    const selection = resolveAvatarSelection(userImage);
    setSelectedAvatarVariant(selection.variant);
    setSelectedAvatarSeed(selection.seed);
    setSelectedAvatarAccent(selection.accent);
  }, [userImage, userName]);

  useEffect(() => {
    if (isSetupName && nameInputRef.current) {
      nameInputRef.current.focus();
      nameInputRef.current.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
    }
  }, [isSetupName]);

  const previewAvatarToken = encodeAvatarToken(
    selectedAvatarVariant,
    selectedAvatarSeed,
    selectedAvatarAccent,
  );

  const savedAvatarSelection = resolveAvatarSelection(userImage);

  // If the account has no hand-picked avatar token saved yet, prefer showing
  // whatever real profile picture we have (e.g. a connected MAL account's
  // picture) instead of the generated placeholder. Saving a new pick from
  // the avatar grid below is the only thing that should override this.
  const hasCustomAvatarToken = parseAvatarToken(userImage) !== null;
  const fallbackAvatarUrl = hasCustomAvatarToken
    ? null
    : userImage || malPicture || null;

  const avatarSelectionChanged =
    selectedAvatarVariant !== savedAvatarSelection.variant ||
    selectedAvatarSeed !== savedAvatarSelection.seed ||
    selectedAvatarAccent !== savedAvatarSelection.accent;

  const displayedAvatarImage =
    !avatarSelectionChanged && fallbackAvatarUrl
      ? fallbackAvatarUrl
      : previewAvatarToken;

  const profileDirty = useMemo(() => {
    if (!isSignedIn) return false;
    const nameChanged = displayName.trim() !== (userName ?? "").trim();
    return avatarSelectionChanged || nameChanged;
  }, [avatarSelectionChanged, displayName, isSignedIn, userName]);

  const handleRandomAvatar = () => {
    const selection = randomAvatarSelection();
    setSelectedAvatarVariant(selection.variant);
    setSelectedAvatarSeed(selection.seed);
    setSelectedAvatarAccent(selection.accent);
  };

  const handleSaveProfile = async () => {
    if (!isSignedIn || !profileDirty) return;

    const trimmedName = displayName.trim();
    if (!trimmedName) {
      toast.error("Display name is required");
      return;
    }

    if (!selectedAvatarSeed) {
      toast.error("Choose an avatar");
      return;
    }

    const avatarToken = encodeAvatarToken(
      selectedAvatarVariant,
      selectedAvatarSeed,
      selectedAvatarAccent,
    );

    setIsSavingProfile(true);
    try {
      const response = await fetch("/api/user", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: trimmedName,
          image: avatarToken,
        }),
      });

      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(
          typeof error.error === "string"
            ? error.error
            : "Failed to save profile",
        );
      }

      // Only send fields that actually changed; `profileDirty` already guards
      // the nothing-changed case above, this avoids redundant JWT rewrites.
      const sessionUpdate: { name?: string; image?: string } = {};
      if (trimmedName !== (userName ?? "").trim()) {
        sessionUpdate.name = trimmedName;
      }
      if (avatarSelectionChanged) {
        sessionUpdate.image = avatarToken;
      }
      if (Object.keys(sessionUpdate).length > 0) {
        await updateSession(sessionUpdate);
      }
      toast.success("Profile updated");
    } catch (error) {
      console.error("Error saving profile:", error);
      toast.error(
        error instanceof Error ? error.message : "Failed to save profile",
      );
    } finally {
      setIsSavingProfile(false);
    }
  };

  const handleDeleteAccount = async () => {
    setIsDeletingAccount(true);

    try {
      const response = await fetch("/api/user", { method: "DELETE" });

      if (!response.ok) {
        throw new Error("Failed to delete account");
      }

      toast.success("Account deleted");
      await signOut({ callbackUrl: "/" });
    } catch (error) {
      console.error("Error deleting account:", error);
      toast.error("Failed to delete account");
      setIsDeletingAccount(false);
    }
  };

  return (
    <div className="relative mx-auto min-h-[calc(100vh-7rem)] w-full max-w-6xl px-4 pt-16 pb-14 md:pt-20 lg:pt-24">
      <div className="overflow-hidden rounded-2xl border border-white/10 bg-black/55 shadow-xl shadow-black/20 backdrop-blur-xl">
        <div className="border-b border-white/10 px-4 py-5 md:px-6">
          <h1 className="text-3xl font-bold tracking-tight text-foreground md:text-4xl">
            Settings
          </h1>
        </div>

        <section className="min-w-0 space-y-4 border-b border-white/10 px-4 py-5 md:px-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h2 className="text-lg font-semibold tracking-tight text-foreground">
                Account
              </h2>
              {isSignedIn && isSetupName && !userName ? (
                <span className="inline-flex animate-pulse items-center rounded-full border border-sky-400/30 bg-sky-400/10 px-2.5 py-0.5 text-xs font-medium text-sky-300">
                  Enter a display name to get started
                </span>
              ) : null}
            </div>
            {isSignedIn ? (
              <div className="flex flex-wrap items-center gap-2">
                {profileDirty ? (
                  <span className="text-xs text-amber-300/90">
                    Unsaved changes
                  </span>
                ) : null}
                <Button
                  type="button"
                  size="sm"
                  disabled={!profileDirty || isSavingProfile}
                  onClick={handleSaveProfile}
                >
                  {isSavingProfile ? (
                    <Loader2 className="mr-2 size-4 animate-spin" />
                  ) : null}
                  Save profile
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="border-white/12 bg-black/25"
                  onClick={() => void signOut({ callbackUrl: "/" })}
                >
                  <LogOut className="mr-2 size-4" />
                  Sign out
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  className="bg-red-500 hover:bg-red-600"
                  onClick={() => setIsDeleteDialogOpen(true)}
                >
                  <Trash2 className="mr-2 size-4" />
                  Delete account
                </Button>
              </div>
            ) : null}
          </div>

          {isSignedIn ? (
            <div className="space-y-4">
              <div className="pb-4">
                <div className="flex flex-col gap-5 lg:flex-row lg:items-center">
                  <div className="flex shrink-0 flex-col items-center">
                    <div className="relative size-24 overflow-hidden rounded-full border border-white/15 bg-white/5 p-0.5 ring-2 ring-primary/20">
                      <ProfileAvatar
                        image={displayedAvatarImage}
                        name={displayName}
                        email={userEmail}
                        size={92}
                        useAvatarShell={false}
                      />
                    </div>
                    <p className="mt-2 max-w-28 truncate text-center text-[11px] capitalize text-zinc-400">
                      {AVATAR_VARIANT_LABELS[selectedAvatarVariant]} ·{" "}
                      {selectedAvatarSeed}
                    </p>
                  </div>

                  <div className="grid min-w-0 flex-1 gap-4 sm:grid-cols-2 lg:max-w-2xl">
                    <div className="space-y-2">
                      <Label htmlFor="settings-display-name">
                        Display name
                      </Label>
                      <Input
                        id="settings-display-name"
                        ref={nameInputRef}
                        placeholder="What should we call you?"
                        value={displayName}
                        onChange={(event) => setDisplayName(event.target.value)}
                        maxLength={100}
                        className={cn(
                          "border-white/12 bg-black/25",
                          isSetupName &&
                            !userName &&
                            "border-sky-400/50 ring-2 ring-sky-400/20",
                        )}
                      />
                    </div>

                    <div className="space-y-2">
                      <Label>Backup email</Label>
                      <p className="truncate rounded-md border border-white/10 bg-black/20 px-3 py-2 text-sm text-zinc-300">
                        {userEmail ||
                          "Signed in with MyAnimeList (no email set)"}
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              <div className="space-y-4 border-t border-white/10 pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Label>Avatar</Label>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="border-white/12 bg-black/25"
                    onClick={handleRandomAvatar}
                  >
                    <Shuffle className="mr-2 size-3.5" />
                    Randomize
                  </Button>
                </div>

                <div className="flex flex-wrap gap-2">
                  {AVATAR_VARIANTS.map((variant) => {
                    const isActive = selectedAvatarVariant === variant;
                    return (
                      <button
                        key={variant}
                        type="button"
                        aria-pressed={isActive}
                        onClick={() => setSelectedAvatarVariant(variant)}
                        className={cn(
                          "rounded-full border px-3 py-1 text-xs font-medium transition",
                          isActive
                            ? "border-primary/40 bg-primary/15 text-primary"
                            : "border-white/10 bg-black/20 text-zinc-300 hover:border-white/25",
                        )}
                      >
                        {AVATAR_VARIANT_LABELS[variant]}
                      </button>
                    );
                  })}
                </div>

                <div className="space-y-2">
                  <Label>Accent</Label>
                  <AvatarAccentPicker
                    value={selectedAvatarAccent}
                    onChange={setSelectedAvatarAccent}
                  />
                </div>

                <div className="group/carousel relative">
                  <div
                    ref={avatarCarouselRef}
                    className="flex gap-2 overflow-x-auto pb-1 scrollbar-none"
                  >
                    {AVATAR_PRESETS.map((seed) => {
                      const token = encodeAvatarToken(
                        selectedAvatarVariant,
                        seed,
                        selectedAvatarAccent,
                      );

                      return (
                        <button
                          key={seed}
                          type="button"
                          aria-label={`Select ${AVATAR_VARIANT_LABELS[selectedAvatarVariant]} avatar ${seed}`}
                          aria-pressed={selectedAvatarSeed === seed}
                          onClick={() => {
                            setSelectedAvatarSeed(seed);
                          }}
                          className={cn(
                            "group w-24 shrink-0 snap-start flex-col items-center gap-1 rounded-xl border p-1.5 transition flex",
                            selectedAvatarSeed === seed
                              ? "border-primary bg-primary/10 ring-1 ring-primary/30"
                              : "border-white/10 bg-black/20 hover:border-white/25",
                          )}
                        >
                          <ProfileAvatar
                            image={token}
                            name={seed}
                            size={48}
                            useAvatarShell={false}
                            className="border border-white/10"
                          />
                          <span className="w-full truncate text-center text-[10px] capitalize text-zinc-400 group-hover:text-zinc-200">
                            {seed}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <div
                    aria-hidden
                    className="pointer-events-none absolute inset-y-0 left-0 w-10 bg-linear-to-r from-black/80 to-transparent"
                  />
                  <div
                    aria-hidden
                    className="pointer-events-none absolute inset-y-0 right-0 w-10 bg-linear-to-l from-black/80 to-transparent"
                  />
                  <button
                    type="button"
                    aria-label="Scroll avatars left"
                    onClick={() => scrollAvatarCarousel(-1)}
                    className="absolute top-1/2 left-1 size-8 -translate-y-1/2 rounded-full border border-white/15 bg-black/70 text-zinc-200 opacity-0 backdrop-blur transition group-hover/carousel:opacity-100 focus-visible:opacity-100 hover:bg-black/90"
                  >
                    <ChevronLeft className="mx-auto size-4" />
                  </button>
                  <button
                    type="button"
                    aria-label="Scroll avatars right"
                    onClick={() => scrollAvatarCarousel(1)}
                    className="absolute top-1/2 right-1 size-8 -translate-y-1/2 rounded-full border border-white/15 bg-black/70 text-zinc-200 opacity-0 backdrop-blur transition group-hover/carousel:opacity-100 focus-visible:opacity-100 hover:bg-black/90"
                  >
                    <ChevronRight className="mx-auto size-4" />
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <Button asChild variant="chrome" className="gap-2.5">
              <Link href={loginHref("/settings")}>
                Sign in
                <LogIn className="size-4 shrink-0" />
              </Link>
            </Button>
          )}
          {isSignedIn && passkeysEnabled ? (
            <div className="border-t border-white/10 pt-5">
              <PasskeysPanel />
            </div>
          ) : null}
          {malSyncEnabled ? (
            <div className="border-t border-white/10 pt-5">
              <MalSyncPanel
                isSignedIn={isSignedIn}
                onStatusChange={handleMalStatusChange}
              />
            </div>
          ) : null}
        </section>

        {process.env.NODE_ENV === "development" ? (
          <DevelopmentAccountSwitcher />
        ) : null}
      </div>

      <AlertDialog
        open={isDeleteDialogOpen}
        onOpenChange={(open) => {
          if (!isDeletingAccount) setIsDeleteDialogOpen(open);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete your account?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently deletes your account and watchlist. This action
              cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeletingAccount}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-500 text-white hover:bg-red-600 focus:ring-red-500"
              disabled={isDeletingAccount}
              onClick={(event) => {
                event.preventDefault();
                void handleDeleteAccount();
              }}
            >
              {isDeletingAccount ? (
                <Loader2 className="mr-2 size-4 animate-spin" />
              ) : null}
              Delete account
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
