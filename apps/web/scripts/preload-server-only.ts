import { register } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

register(
  "server-only",
  pathToFileURL(resolve(import.meta.dirname, "../test/mocks/server-only.ts")),
);
