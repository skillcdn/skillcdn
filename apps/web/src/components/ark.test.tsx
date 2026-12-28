import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PlanetShapes } from "./agents-planet.js";
import { Ark, ArkShapes, ArkVoyage } from "./ark.js";

describe("the builders' illustrations", () => {
  it.each([true, false])(
    "resolves each planet once and keeps the extra shapes on the landing page (voyage: %s)",
    (voyage) => {
      const html = renderToStaticMarkup(
        <>
          <PlanetShapes />
          <ArkShapes />
          {voyage ? <ArkVoyage label="Under way" /> : <Ark />}
        </>,
      );
      // A missing symbol leaves a hole with no browser error. The extra planets belong only to
      // the voyage, never to the small rocket on the start page.
      const uses = [...html.matchAll(/href="#(agents-planet-\d+)"/g)].map((match) => match[1]);
      expect(new Set(uses).size).toBe(voyage ? 6 : 3);
      for (const id of new Set(uses)) {
        expect(html.split(`id="${id}"`)).toHaveLength(2);
      }
      for (const kind of [4, 5, 6]) {
        expect(html.includes(`id="agents-planet-${kind}"`)).toBe(voyage);
      }
    },
  );
});
