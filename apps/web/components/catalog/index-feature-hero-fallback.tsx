/** Reserve the hero viewport while a hub without a bundled snapshot resolves. */
export function IndexFeatureHeroFallback() {
  return (
    <section
      aria-label="Loading featured titles"
      aria-busy="true"
      className="index-hero-viewport-bleed relative min-h-[85svh] bg-white/[0.025] lg:min-h-dvh"
    >
      <div
        aria-hidden="true"
        className="absolute inset-x-0 bottom-12 space-y-5 index-rail-padding"
      >
        <div className="h-12 w-2/3 max-w-lg rounded bg-white/10" />
        <div className="h-4 w-1/2 max-w-md rounded bg-white/5" />
        <div className="h-11 w-32 rounded-full bg-white/10" />
      </div>
    </section>
  );
}
