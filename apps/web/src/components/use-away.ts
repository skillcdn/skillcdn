import { type RefObject, useEffect, useRef } from "react";

/** How far past the window a section still counts as near, so that nothing starts in view. */
const NEAR = "25% 0px";

/**
 * Marks the parts of a page (its sections, or what `parts` selects) that are away from the window
 * with `data-away`, which rests what the stylesheets keep moving in them: a loop costs the browser
 * as much where nobody sees it. A loop says `animation-play-state: var(--moves, running)`, and
 * `base.css` sets the one word for a part that is away. Nothing is away until the page runs.
 */
export function useAway<T extends Element>(parts = ":scope > section"): RefObject<T | null> {
  const ref = useRef<T>(null);
  useEffect(() => {
    const page = ref.current;
    if (page === null) return;
    const sections = [...page.querySelectorAll<HTMLElement>(parts)];
    const watcher = new IntersectionObserver(
      (entries) => {
        for (const { target, isIntersecting } of entries) {
          target.toggleAttribute("data-away", !isIntersecting);
        }
      },
      { rootMargin: NEAR },
    );
    for (const section of sections) watcher.observe(section);
    return () => {
      watcher.disconnect();
      for (const section of sections) section.removeAttribute("data-away");
    };
  }, [parts]);
  return ref;
}
