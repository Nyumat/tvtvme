import { Effect, Either } from "effect";

export const runEffect = async <A, E>(
  effect: Effect.Effect<A, E>,
): Promise<A> => {
  const result = await Effect.runPromise(Effect.either(effect));
  if (Either.isLeft(result)) throw result.left;
  return result.right;
};

export const runEffectOrNull = async <A>(
  effect: Effect.Effect<A, unknown>,
): Promise<A | null> => {
  const result = await Effect.runPromise(Effect.either(effect));
  return Either.isLeft(result) ? null : result.right;
};
