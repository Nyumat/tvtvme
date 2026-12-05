"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { CustomEase } from "gsap/CustomEase";
import { ArrowLeft, Pause, Play, RotateCcw } from "lucide-react";
import Link from "next/link";
import { useRef, useState, type CSSProperties } from "react";
import styles from "./splash.module.css";

gsap.registerPlugin(useGSAP, CustomEase);
const bloomEase = CustomEase.create("splash-bloom", "0.19,1,0.22,1");
const rushEase = CustomEase.create("splash-rush", "0.64,0,0.78,0");

// Perf: 18 static bars, zero per-bar tweens. GSAP only touches the
// container (opacity + scaleX). Positions are de-overlapped so fullscreen
// overdraw stays ~2x instead of 6-8x in the dense core.
const COUNT = 18;
const LIGHTS = (() => {
  const bars = Array.from({ length: COUNT }, (_, index) => {
    const r = ((((index * 137.5) % 100) + 100) % 100) / 100;
    const sign = r < 0.5 ? -1 : 1;
    const mag = Math.pow(Math.abs(r - 0.5) * 2, 1.3) * 50;
    let position = 50 + sign * mag + (((index * 19) % 7) - 3) * 0.15;
    if (position > 48.4 && position < 53.2) {
      position =
        position < 50.8
          ? 48.4 - ((index * 7) % 5) * 0.2
          : 53.2 + ((index * 11) % 5) * 0.2;
    }
    return Math.max(2, Math.min(98, position));
  }).sort((a, b) => a - b);
  // Enforce a minimum gap so bars never stack on each other.
  for (let i = 1; i < bars.length; i++) {
    if (bars[i] - bars[i - 1] < 1.8) bars[i] = Math.min(98, bars[i - 1] + 1.8);
  }
  return bars.map((position, index) => {
    const d = Math.abs(position - 50.8) / 50;
    let color: string;
    let highlight: string;
    if (d < 0.12) {
      color = "#e50914";
      highlight = "#f6121d";
    } else if (d < 0.32) {
      color = ["#e50914", "#f6121d", "#b00710"][index % 3];
      highlight = ["#f6121d", "#e50914", "#c00d18"][index % 3];
    } else if (d < 0.62) {
      color = ["#b00710", "#a50711", "#7a0510"][index % 3];
      highlight = ["#e50914", "#b00710", "#8a060e"][index % 3];
    } else {
      color = ["#7a0510", "#5c040d", "#6d040c"][index % 3];
      highlight = ["#a50711", "#7a0510"][index % 2];
    }
    return {
      id: `light-${index}`,
      position,
      width: 0.3 + ((index * 13) % 7) * 0.05,
      color,
      highlight,
      opacity: Math.min(1, 0.62 + ((index * 7) % 9) * 0.042),
    };
  });
})();

export function SplashExperience() {
  const root = useRef<HTMLDivElement>(null);
  const timeline = useRef<gsap.core.Timeline | null>(null);
  const scrubber = useRef<HTMLInputElement>(null);
  const readout = useRef<HTMLOutputElement>(null);
  const lastUi = useRef({ t: -1, p: -1 });
  const slowRef = useRef(false);
  const [paused, setPaused] = useState(false);
  const [playing, setPlaying] = useState(true);
  const [slow, setSlow] = useState(false);
  const [reduced, setReduced] = useState(false);

  useGSAP(
    () => {
      const media = gsap.matchMedia();
      media.add(
        {
          full: "(prefers-reduced-motion: no-preference)",
          reduced: "(prefers-reduced-motion: reduce)",
        },
        (context) => {
          const reduce = Boolean(context.conditions?.reduced);
          setReduced(reduce);
          setPaused(false);
          setPlaying(!reduce);
          const sequence = gsap.timeline({
            defaults: { ease: "power3.out", overwrite: "auto" },
            onStart: () => {
              setPlaying(true);
              setPaused(false);
            },
            onUpdate: () => {
              const t = sequence.time();
              const p = sequence.progress();
              const last = lastUi.current;
              if (Math.abs(t - last.t) < 0.08 && Math.abs(p - last.p) < 0.008)
                return;
              last.t = t;
              last.p = p;
              if (scrubber.current) scrubber.current.value = String(p * 100);
              if (readout.current)
                readout.current.value = `${t.toFixed(1)} / ${sequence.duration().toFixed(1)} s`;
            },
            onComplete: () => {
              setPaused(true);
              setPlaying(false);
            },
          });
          timeline.current = sequence;
          sequence.timeScale(slowRef.current ? 0.45 : 1);

          if (reduce) {
            sequence
              .fromTo(
                "[data-monogram]",
                { opacity: 0.35 },
                { opacity: 1, duration: 0.4 },
              )
              .to("[data-monogram]", { opacity: 0, duration: 0.4 }, "+=0.3");
          } else {
            sequence
              .set("[data-light-field]", {
                opacity: 0,
                scaleX: 0.12,
                transformOrigin: "50% 50%",
              })
              .set("[data-ribbon]", {
                scaleY: 0,
                opacity: 0,
                transformOrigin: "50% 0%",
              })
              .set("[data-flash]", { opacity: 0 })
              .set("[data-specular]", { opacity: 0 })
              .set("[data-core-glow]", { opacity: 0 })
              .set("[data-monogram]", {
                opacity: 0,
                scale: 0.94,
                transformOrigin: "50% 50%",
              })
              // BUILD: N fades in as it wipes top-down — never a gray sliver.
              .addLabel("ignite", 0.15)
              .to(
                "[data-ribbon]",
                {
                  scaleY: 1,
                  opacity: 1,
                  duration: 0.7,
                  stagger: { each: 0.08, from: "start" },
                  ease: "power2.out",
                },
                "ignite",
              )
              .to(
                "[data-monogram]",
                { opacity: 1, scale: 1, duration: 1.2, ease: bloomEase },
                "ignite",
              )
              .to(
                "[data-specular]",
                { opacity: 0.12, duration: 0.6, ease: "power2.out" },
                "ignite+=0.9",
              )
              // STRETCH
              .addLabel("stretch", 1.85)
              .to(
                "[data-specular]",
                { opacity: 0, duration: 0.3, ease: "power2.in" },
                "stretch",
              )
              .to(
                "[data-dissolve]",
                { opacity: 0, duration: 0.35, ease: "power2.in" },
                "stretch",
              )
              .to(
                "[data-spine]",
                {
                  scaleY: 2.1,
                  duration: 0.5,
                  transformOrigin: "50% 50%",
                  ease: "power3.in",
                },
                "stretch+=0.05",
              )
              // BURST: container-only tweens, filaments stay static.
              .addLabel("spectrum", 2.3)
              .to(
                "[data-core-glow]",
                { opacity: 0.8, duration: 0.3, ease: "power2.out" },
                "spectrum",
              )
              .to(
                "[data-light-field]",
                { opacity: 1, duration: 0.14, ease: "none" },
                "spectrum",
              )
              .to(
                "[data-monogram]",
                { opacity: 0, duration: 0.15, ease: "none" },
                "spectrum+=0.08",
              )
              .to(
                "[data-light-field]",
                { scaleX: 1, duration: 0.7, ease: "power2.inOut" },
                "spectrum+=0.12",
              )
              .to(
                "[data-light-field]",
                { scaleX: 6, duration: 0.6, ease: rushEase },
                "spectrum+=0.75",
              )
              .to(
                "[data-core-glow]",
                { opacity: 0, duration: 0.3, ease: "none" },
                "spectrum+=0.9",
              )
              .to(
                "[data-flash]",
                { opacity: 0.7, duration: 0.07, ease: "none" },
                "spectrum+=1.28",
              )
              .to(
                "[data-light-field]",
                { opacity: 0, duration: 0.12, ease: "none" },
                "spectrum+=1.3",
              )
              .to(
                "[data-flash]",
                { opacity: 0, duration: 0.18, ease: "none" },
                "spectrum+=1.35",
              );
          }

          let resumeOnVisible = false;
          const onVisibility = () => {
            if (document.hidden) {
              resumeOnVisible = !sequence.paused() && sequence.progress() < 1;
              sequence.pause();
            } else if (resumeOnVisible) {
              sequence.resume();
              resumeOnVisible = false;
            }
          };
          document.addEventListener("visibilitychange", onVisibility);
          return () => {
            document.removeEventListener("visibilitychange", onVisibility);
            if (timeline.current === sequence) timeline.current = null;
          };
        },
        root,
      );
      return () => media.revert();
    },
    { scope: root },
  );

  const replay = () => {
    timeline.current?.restart();
    setPaused(false);
    setPlaying(true);
  };
  const togglePlayback = () => {
    const sequence = timeline.current;
    if (!sequence) return;
    if (sequence.progress() === 1) return replay();
    sequence.paused(!sequence.paused());
    setPaused(sequence.paused());
    setPlaying(!sequence.paused());
  };

  return (
    <div ref={root} className={styles.root} data-playing={playing && !paused}>
      <header className={styles.header}>
        <Link href="/" className={styles.back}>
          <ArrowLeft size={16} /> Back to browse
        </Link>
        <span className={styles.preview}>Splash preview</span>
      </header>

      <section className={styles.stage} aria-label="N splash animation">
        <div className={styles.coreGlow} data-core-glow aria-hidden="true" />
        <div className={styles.lightField} data-light-field aria-hidden="true">
          {LIGHTS.map((light) => (
            <span
              key={light.id}
              className={styles.filament}
              style={
                {
                  left: `${light.position}%`,
                  width: `${light.width}%`,
                  opacity: light.opacity,
                  "--light-color": light.color,
                  "--light-highlight": light.highlight,
                } as CSSProperties
              }
            />
          ))}
          <div className={styles.lightFade} aria-hidden="true" />
        </div>
        <div className={styles.monogram} data-monogram aria-hidden="true">
          <div data-ribbon data-spine className={styles.spine} />
          <div data-ribbon data-dissolve className={styles.rightRibbon} />
          <div data-ribbon data-dissolve className={styles.diagonal} />
          <div data-specular className={styles.specular} />
        </div>
        <div className={styles.flash} data-flash aria-hidden="true" />
      </section>

      <footer className={styles.controls}>
        <div className={styles.transport}>
          <button type="button" onClick={replay}>
            <RotateCcw size={16} /> Replay
          </button>
          <button
            type="button"
            onClick={togglePlayback}
            aria-label={paused ? "Play animation" : "Pause animation"}
          >
            {paused ? <Play size={16} /> : <Pause size={16} />}
          </button>
          <button
            type="button"
            aria-pressed={slow}
            onClick={() => {
              const next = !slow;
              slowRef.current = next;
              setSlow(next);
              timeline.current?.timeScale(next ? 0.45 : 1);
            }}
          >
            0.45×
          </button>
        </div>
        <div className={styles.seek}>
          <label htmlFor="splash-progress" className="sr-only">
            Animation progress
          </label>
          <input
            ref={scrubber}
            id="splash-progress"
            type="range"
            min="0"
            max="100"
            step="0.1"
            defaultValue="0"
            onChange={(event) => {
              timeline.current
                ?.pause()
                .progress(Number(event.target.value) / 100);
              setPaused(true);
              setPlaying(false);
            }}
          />
          <output ref={readout} htmlFor="splash-progress" aria-live="off">
            0.0 / 3.8 s
          </output>
        </div>
        <span className={styles.note}>
          {reduced ? "Reduced motion" : "Sound off"}
        </span>
      </footer>
    </div>
  );
}
