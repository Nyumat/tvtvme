export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { installNodeReadableToWebPatch } = await import(
    "@/lib/http/node-readable-to-web"
  );
  installNodeReadableToWebPatch();
}
