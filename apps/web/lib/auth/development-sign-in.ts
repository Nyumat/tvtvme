import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";

// Only the guarded server action may invoke the credentials provider.
// Direct requests to /api/auth/callback/development cannot enter this context.
const developmentSignIn = new AsyncLocalStorage<boolean>();

export const withDevelopmentSignIn = <T>(
  action: () => Promise<T>,
): Promise<T> => developmentSignIn.run(true, action);

export const isDevelopmentSignIn = (): boolean =>
  process.env.NODE_ENV === "development" &&
  developmentSignIn.getStore() === true;
