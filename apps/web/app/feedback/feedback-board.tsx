"use client";

import { Button } from "@/components/ui/button";
import {
  compactFeatureText,
  featureVoteDelta,
  nextFeatureVote,
} from "@/lib/feedback/validate";
import type {
  FeedbackItem,
  FeedbackSort,
  FeedbackVote,
} from "@/lib/feedback/types";
import { cn } from "@/lib/utils";
import { ArrowUp } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useOptimistic, useState, useTransition } from "react";
import {
  castFeatureVote,
  deleteFeatureRequest,
  postFeatureRequest,
  updateFeatureRequest,
} from "./actions";
import {
  FeedbackPosterMenu,
  FeedbackRequestEditor,
} from "./feedback-poster-menu";

type BoardAction =
  | { type: "vote"; id: string; choice: Exclude<FeedbackVote, null> }
  | { type: "edit"; id: string; title: string; body: string | null }
  | { type: "delete"; id: string };

export function FeedbackBoard({
  items,
  sort,
  canModerate,
}: {
  items: FeedbackItem[];
  sort: FeedbackSort;
  canModerate: boolean;
}) {
  return (
    <>
      <FeedbackComposer sort={sort} />
      <FeedbackList
        initialItems={items}
        sort={sort}
        canModerate={canModerate}
      />
    </>
  );
}

function FeedbackComposer({ sort }: { sort: FeedbackSort }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <form
      className="mt-8"
      onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form);
        setError(null);
        startTransition(async () => {
          const result = await postFeatureRequest(data);
          if (!result.ok) {
            setError(result.error);
            return;
          }
          form.reset();
          if (sort !== "new") {
            router.push("/feedback?sort=new");
          }
        });
      }}
    >
      <div className="rounded-lg border border-white/10 bg-white/[0.02] transition-colors focus-within:border-white/30">
        <label className="sr-only" htmlFor="feature-title">
          Feature
        </label>
        <div className="flex items-baseline gap-2 px-3.5 pt-3">
          <span aria-hidden="true" className="text-[15px] text-[#666]">
            &gt;
          </span>
          <input
            id="feature-title"
            name="title"
            required
            minLength={4}
            maxLength={80}
            autoComplete="off"
            placeholder="Request a feature"
            onChange={() => setError(null)}
            className="min-w-0 flex-1 bg-transparent text-[15px] tracking-[-0.011em] text-[#ededed] outline-none placeholder:text-[#4d4d4d]"
          />
        </div>
        <label className="sr-only" htmlFor="feature-body">
          Details
        </label>
        <textarea
          id="feature-body"
          name="body"
          rows={2}
          maxLength={400}
          placeholder="Details, optional"
          className="mt-1 w-full resize-none bg-transparent px-3.5 text-[13px] leading-5 text-[#a1a1a1] outline-none placeholder:text-[#4d4d4d]"
        />
        <div className="flex justify-end px-2 pb-2">
          <Button
            type="submit"
            variant="secondary"
            size="icon"
            disabled={pending}
            aria-label="Post"
            className="size-8"
          >
            <ArrowUp className="size-4" strokeWidth={2} aria-hidden="true" />
          </Button>
        </div>
      </div>
      <input
        name="website"
        tabIndex={-1}
        autoComplete="off"
        defaultValue=""
        aria-hidden="true"
        className="absolute -left-[9999px] h-px w-px opacity-0"
      />
      {error ? (
        <p role="alert" className="mt-2 text-[13px] text-[#ff5d5d]">
          {error}
        </p>
      ) : null}
    </form>
  );
}

function FeedbackList({
  initialItems,
  sort,
  canModerate,
}: {
  initialItems: FeedbackItem[];
  sort: FeedbackSort;
  canModerate: boolean;
}) {
  const [voteError, setVoteError] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const [items, applyBoard] = useOptimistic(
    initialItems,
    (current, action: BoardAction) => {
      if (action.type === "delete") {
        return current.filter((item) => item.id !== action.id);
      }
      return current.map((item) => {
        if (item.id !== action.id) {
          return item;
        }
        if (action.type === "edit") {
          return { ...item, title: action.title, body: action.body };
        }
        const vote = nextFeatureVote(item.vote, action.choice);
        return {
          ...item,
          vote,
          voteCount: item.voteCount + featureVoteDelta(item.vote, vote),
        };
      });
    },
  );

  function vote(id: string, choice: Exclude<FeedbackVote, null>) {
    setVoteError(null);
    setPendingId(id);
    startTransition(async () => {
      applyBoard({ type: "vote", id, choice });
      try {
        const result = await castFeatureVote(id, choice);
        if (!result.ok) {
          setVoteError(result.error);
        }
      } finally {
        setPendingId(null);
      }
    });
  }

  function saveEdit(id: string, title: string, body: string) {
    setEditError(null);
    setPendingId(id);
    startTransition(async () => {
      const trimmedBody = compactFeatureText(body);
      applyBoard({
        type: "edit",
        id,
        title: compactFeatureText(title),
        body: trimmedBody || null,
      });
      const data = new FormData();
      data.set("title", title);
      data.set("body", body);
      try {
        const result = await updateFeatureRequest(id, data);
        if (!result.ok) {
          setEditError(result.error);
          return;
        }
        setEditingId(null);
      } finally {
        setPendingId(null);
      }
    });
  }

  function remove(id: string) {
    setVoteError(null);
    setPendingId(id);
    startTransition(async () => {
      applyBoard({ type: "delete", id });
      try {
        const result = await deleteFeatureRequest(id);
        if (!result.ok) {
          setVoteError(result.error);
        }
      } finally {
        setPendingId(null);
      }
    });
  }

  return (
    <section className="mt-10" aria-label="Requests">
      <div className="flex items-center gap-4 text-[13px]">
        <SortLink href="/feedback" active={sort === "top"}>
          Top
        </SortLink>
        <SortLink href="/feedback?sort=new" active={sort === "new"}>
          New
        </SortLink>
        {items.length > 0 ? (
          <span className="ml-auto tabular-nums text-[#555]">
            {items.length}
          </span>
        ) : null}
      </div>
      {voteError ? (
        <p role="alert" className="mt-3 text-[13px] text-[#ff5d5d]">
          {voteError}
        </p>
      ) : null}
      {items.length === 0 ? (
        <p className="mt-2 border-t border-white/10 py-12 text-[13px] text-[#666]">
          No requests yet.
        </p>
      ) : (
        <ul className="mt-2 border-t border-white/10">
          {items.map((item) => (
            <li
              key={item.id}
              className="flex gap-4 border-b border-white/10 py-4"
            >
              <div className="flex w-8 shrink-0 flex-col items-center">
                <VoteArrow
                  direction="up"
                  active={item.vote === "up"}
                  title={item.title}
                  disabled={pendingId === item.id}
                  onVote={() => vote(item.id, "up")}
                />
                <span
                  className={cn(
                    "min-w-6 text-center text-[13px] font-medium tabular-nums leading-4",
                    item.vote === "up" && "text-[#3ddc84]",
                    item.vote === "down" && "text-[#ff5d5d]",
                    item.vote === null && "text-[#ededed]",
                  )}
                >
                  {item.voteCount}
                </span>
                <VoteArrow
                  direction="down"
                  active={item.vote === "down"}
                  title={item.title}
                  disabled={pendingId === item.id}
                  onVote={() => vote(item.id, "down")}
                />
              </div>
              <div className="min-w-0 flex-1 pt-0.5">
                {canModerate && editingId === item.id ? (
                  <FeedbackRequestEditor
                    item={item}
                    pending={pendingId === item.id}
                    error={editError}
                    onCancel={() => {
                      setEditingId(null);
                      setEditError(null);
                    }}
                    onSave={(title, body) => saveEdit(item.id, title, body)}
                  />
                ) : (
                  <>
                    <h2 className="wrap-break-word text-[15px] font-medium leading-5 tracking-[-0.015em]">
                      {canModerate ? (
                        <FeedbackPosterMenu
                          item={item}
                          pending={pendingId === item.id}
                          onEdit={() => {
                            setEditError(null);
                            setEditingId(item.id);
                          }}
                          onDelete={() => remove(item.id)}
                        />
                      ) : (
                        compactFeatureText(item.title)
                      )}
                    </h2>
                    {item.body && compactFeatureText(item.body) ? (
                      <p className="mt-1 wrap-break-word text-[13px] leading-5 text-[#888]">
                        {compactFeatureText(item.body)}
                      </p>
                    ) : null}
                  </>
                )}
                <p className="mt-2 text-[12px] text-[#555]">{item.ageLabel}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function SortLink({
  href,
  active,
  children,
}: {
  href: string;
  active: boolean;
  children: string;
}) {
  return (
    <Link
      href={href}
      scroll={false}
      aria-current={active ? "page" : undefined}
      className={cn(
        "transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white",
        active ? "text-white" : "text-[#666] hover:text-[#aaa]",
      )}
    >
      {children}
    </Link>
  );
}

function VoteArrow({
  direction,
  active,
  title,
  disabled,
  onVote,
}: {
  direction: "up" | "down";
  active: boolean;
  title: string;
  disabled: boolean;
  onVote: () => void;
}) {
  const up = direction === "up";
  const label = active
    ? up
      ? "Remove upvote"
      : "Remove downvote"
    : up
      ? `Upvote ${title}`
      : `Downvote ${title}`;

  return (
    <button
      type="button"
      disabled={disabled}
      aria-pressed={active}
      aria-label={label}
      onClick={onVote}
      className={cn(
        "flex size-6 items-center justify-center rounded-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:opacity-40",
        up ? "hover:text-[#3ddc84]" : "hover:text-[#ff5d5d]",
        active
          ? up
            ? "text-[#3ddc84]"
            : "text-[#ff5d5d]"
          : "text-[#666] hover:bg-white/5",
      )}
    >
      <svg
        width="14"
        height="10"
        viewBox="0 0 14 10"
        aria-hidden="true"
        className={up ? undefined : "rotate-180"}
      >
        <path d="M7 0.6 13.2 9.4H0.8Z" fill="currentColor" />
      </svg>
    </button>
  );
}
