import { PlaygroundConcepts } from "@/components/playground/playground-concepts";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Design concepts | tvtvme",
  description: "Full-viewport redesign concepts.",
  robots: { index: false, follow: false },
};

export default function PlaygroundPage() {
  return (
    <main>
      <h1 className="sr-only">Design concepts</h1>
      <PlaygroundConcepts />
    </main>
  );
}
