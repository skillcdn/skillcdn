import type { AddressHost, EmbedLimits, Entitlements, HostRepository } from "@skillcdn/core";
import type { EmbeddingScope } from "../config/config.js";

// What may be embedded (ADR-0064, point 4): the scope the deployment configured decides which
// repositories at all, and the `Entitlements` port decides for each, with the bounds it names.
// Both the api, before it queues, and the worker, before it embeds, ask the same question. How
// much is embedded is the worker's to hold: to the bounds the deployment configured for what
// its operator does not list, beside the port's (ADR-0203).

/** Whether repositories of this visibility are embedded under the scope. */
export function withinScope(scope: EmbeddingScope, visibility: "public" | "private"): boolean {
  return scope === "all" || (scope === "public" && visibility === "public");
}

export interface EmbedPolicy {
  readonly scope: EmbeddingScope;
  readonly entitlements: Entitlements;
  /**
   * The bounds the deployment configured (`EMBEDDINGS_MAX_*`), which a slice of embedding is held
   * to ({@link embedBoundsOf}); a bound left out is none. Left out whole by whoever asks only
   * whether a repository may be embedded, as the api does before it queues.
   */
  readonly bounds?: Partial<EmbedLimits> | undefined;
}

export type EmbedDecision =
  | {
      readonly allowed: true;
      /** The bounds the port named for the repository; a bound left out is none of the port's. */
      readonly limits: Partial<EmbedLimits>;
    }
  | {
      readonly allowed: false;
      /** `scope`: the deployment does not embed repositories like this one. `refused`: the entitlements said no. */
      readonly reason: "scope" | "refused";
    };

/** Whether a repository may be embedded, and within which bounds of the port's. */
export async function decideEmbedding(
  policy: EmbedPolicy,
  host: AddressHost,
  repository: HostRepository,
): Promise<EmbedDecision> {
  if (!withinScope(policy.scope, repository.visibility)) {
    return { allowed: false, reason: "scope" };
  }
  const decision = await policy.entitlements.check({
    action: "embed",
    account: repository.owner,
    repository: {
      hostRepoId: repository.hostRepoId,
      visibility: repository.visibility,
      host,
      owner: repository.owner.login,
      name: repository.name,
    },
  });
  return decision.allowed
    ? { allowed: true, limits: decision.embed ?? {} }
    : { allowed: false, reason: "refused" };
}

/** The smaller of two bounds, where a bound that is not named is none. */
const smaller = (a: number | undefined, b: number | undefined): number | undefined =>
  a === undefined ? b : b === undefined ? a : Math.min(a, b);

/**
 * The bounds the embedding of one repository is held to (ADR-0203): those the deployment
 * configured and those the port named for the repository, the smaller where both name one, so
 * that neither is passed. A repository of the first rank (ADR-0072), which the operator lists or
 * keeps in the deployment's own directory, is held to the port's alone: the deployment's bounds
 * are for what anyone may have it embed, and what its operator put there is theirs to answer for.
 */
export function embedBoundsOf(
  configured: Partial<EmbedLimits> | undefined,
  named: Partial<EmbedLimits>,
  listed: boolean,
): Partial<EmbedLimits> {
  const own = listed ? {} : (configured ?? {});
  const maxBytesPerRepository = smaller(own.maxBytesPerRepository, named.maxBytesPerRepository);
  const maxBytesPerAccountPerDay = smaller(
    own.maxBytesPerAccountPerDay,
    named.maxBytesPerAccountPerDay,
  );
  return {
    ...(maxBytesPerRepository === undefined ? {} : { maxBytesPerRepository }),
    ...(maxBytesPerAccountPerDay === undefined ? {} : { maxBytesPerAccountPerDay }),
  };
}
