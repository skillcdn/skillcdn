import type { EmbedLimits } from "@skillcdn/core";
import { describe, expect, it } from "vitest";
import { embedBoundsOf } from "./scope.js";

// The bounds an embedding is held to (ADR-0203): the deployment's own, from its configuration,
// beside those the `Entitlements` port names for the repository.

describe("the bounds an embedding is held to", () => {
  const configured: EmbedLimits = { maxBytesPerRepository: 800, maxBytesPerAccountPerDay: 3200 };
  const cases: readonly (readonly [
    string,
    Partial<EmbedLimits> | undefined,
    Partial<EmbedLimits>,
    boolean,
    Partial<EmbedLimits>,
  ])[] = [
    ["the deployment's, where the port names none", configured, {}, false, configured],
    [
      "the port's, where the deployment configured none",
      {},
      { maxBytesPerRepository: 500 },
      false,
      { maxBytesPerRepository: 500 },
    ],
    [
      "the port's, where the deployment's were left out",
      undefined,
      { maxBytesPerAccountPerDay: 500 },
      false,
      { maxBytesPerAccountPerDay: 500 },
    ],
    [
      "the smaller of the two, bound by bound",
      configured,
      { maxBytesPerRepository: 500, maxBytesPerAccountPerDay: 9000 },
      false,
      { maxBytesPerRepository: 500, maxBytesPerAccountPerDay: 3200 },
    ],
    [
      "each where only one of the two names it",
      { maxBytesPerRepository: 800 },
      { maxBytesPerAccountPerDay: 9000 },
      false,
      { maxBytesPerRepository: 800, maxBytesPerAccountPerDay: 9000 },
    ],
    [
      "a bound of nothing, where the port names one",
      configured,
      { maxBytesPerRepository: 0 },
      false,
      { maxBytesPerRepository: 0, maxBytesPerAccountPerDay: 3200 },
    ],
    ["none, where neither names one", {}, {}, false, {}],
    ["none of the deployment's, for what the operator lists", configured, {}, true, {}],
    [
      "the port's alone for what the operator lists, larger than the deployment's too",
      configured,
      { maxBytesPerRepository: 9000 },
      true,
      { maxBytesPerRepository: 9000 },
    ],
  ];

  it.each(cases)("are %s", (_name, deployment, port, listed, held) => {
    expect(embedBoundsOf(deployment, port, listed)).toEqual(held);
  });
});
