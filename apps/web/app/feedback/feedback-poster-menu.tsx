"use client";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import type { FeedbackItem, FeedbackPoster } from "@/lib/feedback/types";
import { compactFeatureText } from "@/lib/feedback/validate";
import * as HoverCard from "@radix-ui/react-hover-card";
import { Check } from "lucide-react";
import { useEffect, useState } from "react";

const POSTER_MENU_EVENT = "nf-feedback-poster-menu";

function posterName(poster: FeedbackPoster | null | undefined): string {
  if (!poster) {
    return "Signed out";
  }
  const name = poster.name?.trim();
  if (name) {
    return name;
  }
  const email = poster.email?.trim();
  if (email?.includes("@")) {
    return email.slice(0, email.indexOf("@"));
  }
  return "Signed in";
}

function posterDetail(
  poster: FeedbackPoster | null | undefined,
): string | null {
  if (!poster) {
    return "No account on this request";
  }
  const email = poster.email?.trim();
  return email || null;
}

export function FeedbackPosterMenu({
  item,
  pending,
  onEdit,
  onDelete,
}: {
  item: FeedbackItem;
  pending: boolean;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const title = compactFeatureText(item.title);
  const name = posterName(item.poster);
  const detail = posterDetail(item.poster);

  useEffect(() => {
    function onOther(event: Event) {
      if ((event as CustomEvent<string>).detail === item.id) {
        return;
      }
      setPinned(false);
      setOpen(false);
      setConfirming(false);
    }
    window.addEventListener(POSTER_MENU_EVENT, onOther);
    return () => window.removeEventListener(POSTER_MENU_EVENT, onOther);
  }, [item.id]);
  const initial =
    name === "Signed out" || name === "Signed in"
      ? "?"
      : name.slice(0, 1).toUpperCase();

  function close() {
    setPinned(false);
    setOpen(false);
    setConfirming(false);
  }

  return (
    <HoverCard.Root
      open={open}
      openDelay={200}
      closeDelay={160}
      onOpenChange={(next) => {
        if (next) {
          window.dispatchEvent(
            new CustomEvent(POSTER_MENU_EVENT, { detail: item.id }),
          );
        }
        if (!next && pinned) {
          return;
        }
        setOpen(next);
        if (!next) {
          setPinned(false);
          setConfirming(false);
        }
      }}
    >
      <HoverCard.Trigger asChild>
        <button
          type="button"
          aria-label={`Details for ${title}`}
          onClick={() => {
            setPinned(true);
            setOpen(true);
          }}
          className="bg-transparent p-0 text-left wrap-break-word text-[15px] font-medium leading-5 tracking-[-0.015em] text-[#ededed] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
        >
          {title}
        </button>
      </HoverCard.Trigger>
      <HoverCard.Portal>
        <HoverCard.Content
          side="bottom"
          align="start"
          sideOffset={8}
          collisionPadding={16}
          onPointerDownOutside={close}
          onEscapeKeyDown={close}
          className="z-[60] w-60 rounded-lg border border-white/10 bg-[#0a0a0a]/95 p-3 text-[#ededed] shadow-lg outline-none backdrop-blur-md data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0"
        >
          <div className="flex items-center gap-2.5">
            <Avatar className="size-7">
              {item.poster?.image ? (
                <AvatarImage src={item.poster.image} alt="" />
              ) : null}
              <AvatarFallback className="bg-white/10 text-[11px] text-[#ededed]">
                {initial}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0">
              <p className="truncate text-[13px] font-medium leading-4">
                {name}
              </p>
              {detail ? (
                <p className="mt-0.5 truncate text-[12px] leading-4 text-[#888]">
                  {detail}
                </p>
              ) : null}
            </div>
          </div>
          <div className="mt-2.5 border-t border-white/10 pt-2">
            {confirming ? (
              <div>
                <p className="px-2 py-1 text-[13px]">Delete this request?</p>
                <button
                  type="button"
                  disabled={pending}
                  onClick={onDelete}
                  className="mt-0.5 w-full rounded-md px-2 py-1.5 text-left text-[13px] text-[#ff5d5d] hover:bg-white/5 disabled:opacity-40"
                >
                  Delete
                </button>
                <button
                  type="button"
                  onClick={() => setConfirming(false)}
                  className="w-full rounded-md px-2 py-1.5 text-left text-[13px] text-[#ededed] hover:bg-white/5"
                >
                  Keep
                </button>
              </div>
            ) : (
              <div>
                <button
                  type="button"
                  onClick={() => {
                    close();
                    onEdit();
                  }}
                  className="w-full rounded-md px-2 py-1.5 text-left text-[13px] text-[#ededed] hover:bg-white/5"
                >
                  Edit
                </button>
                <button
                  type="button"
                  onClick={() => setConfirming(true)}
                  className="w-full rounded-md px-2 py-1.5 text-left text-[13px] text-[#ededed] hover:bg-white/5"
                >
                  Delete
                </button>
              </div>
            )}
          </div>
        </HoverCard.Content>
      </HoverCard.Portal>
    </HoverCard.Root>
  );
}

export function FeedbackRequestEditor({
  item,
  pending,
  error,
  onCancel,
  onSave,
}: {
  item: FeedbackItem;
  pending: boolean;
  error: string | null;
  onCancel: () => void;
  onSave: (title: string, body: string) => void;
}) {
  const [title, setTitle] = useState(item.title);
  const [body, setBody] = useState(item.body ?? "");
  const titleId = `feature-edit-title-${item.id}`;
  const bodyId = `feature-edit-body-${item.id}`;

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onSave(title, body);
      }}
    >
      <label className="sr-only" htmlFor={titleId}>
        Feature
      </label>
      <div className="flex items-baseline gap-2">
        <span aria-hidden="true" className="text-[15px] text-[#666]">
          &gt;
        </span>
        <input
          id={titleId}
          required
          minLength={4}
          maxLength={80}
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder="Request a feature"
          className="min-w-0 flex-1 bg-transparent text-[15px] tracking-[-0.011em] text-[#ededed] outline-none placeholder:text-[#4d4d4d]"
        />
      </div>
      <label className="sr-only" htmlFor={bodyId}>
        Details
      </label>
      <textarea
        id={bodyId}
        rows={2}
        maxLength={400}
        value={body}
        onChange={(event) => setBody(event.target.value)}
        placeholder="Details, optional"
        className="mt-1 w-full resize-none bg-transparent text-[13px] leading-5 text-[#a1a1a1] outline-none placeholder:text-[#4d4d4d]"
      />
      <div className="mt-2 flex items-center justify-end gap-3">
        <button
          type="button"
          onClick={onCancel}
          className="text-[13px] text-[#888] hover:text-[#ededed]"
        >
          Cancel
        </button>
        <Button
          type="submit"
          variant="secondary"
          size="icon"
          disabled={pending}
          aria-label="Save"
          className="size-8"
        >
          <Check className="size-4" strokeWidth={2} aria-hidden="true" />
        </Button>
      </div>
      {error ? (
        <p role="alert" className="mt-2 text-[13px] text-[#ff5d5d]">
          {error}
        </p>
      ) : null}
    </form>
  );
}
