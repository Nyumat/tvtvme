export type FeedbackSort = "top" | "new";

export type FeedbackVote = "up" | "down" | null;

export type FeedbackPoster = {
  name: string | null;
  email: string | null;
  image: string | null;
};

export type FeedbackItem = {
  id: string;
  title: string;
  body: string | null;
  voteCount: number;
  vote: FeedbackVote;
  ageLabel: string;
  poster?: FeedbackPoster | null;
};

export type FeedbackAuthor = {
  userId: string;
  name: string | null;
  email: string | null;
  image: string | null;
};

export type FeedbackPostResult =
  | { ok: true; ignored?: boolean }
  | { ok: false; error: string };

export type FeedbackVoteResult =
  | { ok: true; vote: FeedbackVote; voteCount: number }
  | { ok: false; error: string };
