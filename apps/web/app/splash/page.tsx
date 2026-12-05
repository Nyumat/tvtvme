import type { Metadata } from "next";
import { SplashExperience } from "./splash-experience";

export const metadata: Metadata = {
  title: "Splash preview",
  robots: { index: false, follow: false },
};

export default function SplashPage() {
  return <SplashExperience />;
}
