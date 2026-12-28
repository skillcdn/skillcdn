# Gotchas of apps/web

What was learned in this workspace the hard way, beside its rules in [`AGENTS.md`](AGENTS.md), which says when to read this page.
Add to it what you learn the same way.

- The integrated server caches the built web manifest and templates at startup.
  Restart it after rebuilding `WEB_ROOT`; otherwise it can reference removed asset hashes.
  Vite development previews reload changes automatically.
- A video only plays on some phones when the server answers byte ranges, which the integrated server does; a static host or a cache in front has to as well.
  A clip's poster is its first frame on purpose: with any other frame, playback starts with a visible jump.
- Muted autoplay is not guaranteed: Samsung Internet can be set to refuse it, and saver modes refuse it.
  A refused clip becomes the same clip as an animated image, never a control laid over it; under reduced motion the page does not ask, and the poster stands.
  A remote desktop session turns Windows animations off, so a browser there reports reduced motion: check that before calling a clip broken.
- `boot.js` may hide a page while the visitor's language is applied, but must preserve the server's `html.lang`, which says what the server sent.
  The client decides whether to hydrate from the root's `data-lang`, which no script before it touches, and `html.lang`, which must agree; only `applyHead` changes `html.lang` after rendering.
- Two ways a soft light grows a hard edge, both of which look like a blur that is not strong enough and are not.
  A radial gradient reaches its farthest corner by default, so in a box that is rounded or not square it is still opaque where the rounding cuts it: say `closest-side` when the fill must end where the box does.
  And a mask image is tiled and clipped to its own box, so putting one on a blurred element cuts the blur off at the box edge — which, on a glow, is an arc across the middle of it.
  Darken with a veil over the light instead of masking the light.
- A box with no fill of its own cannot keep a fixed hairline.
  `--color-border` is a colour, so the line is only as visible as the difference between it and whatever is behind it, and over the lights that difference goes to nothing exactly where the page is brightest — measured, the rules between the questions ran 1.00:1, the very colour of the ground they were drawn on.
  A line that has to hold over a varying ground is white let through (`--color-border-lit`), which lightens whatever is behind it and reads the same everywhere.
  Keep the fixed colours for a line on a surface.
- A decorative light behind a section is `z-index: -1` inside it, which puts it behind that section and in front of every section painted before it — and `isolation: isolate` on the section is what keeps it there.
  Pin such a light with `position: fixed` and it is still painted with its own section, so it lands wherever the window is over everything above it: that is how a section light comes to lie on the hero's title instead of behind it.
  Without the isolation it falls through to the page's own negative layer, behind all of the page's words; keep the isolation only on a section that has a surface of its own for the light to sit over.
  And the first section is a case apart, because a `view()` timeline's `cover` range opens a whole window before its subject arrives: the first section is already part-way through its pass on the first screen, so a fade that starts dark leaves that screen unlit and only one that starts lit can light it.
- An animation the stylesheet runs is the compositor's only on an HTML element.
  Measured in Chromium (158): `translate` and `rotate` animated on an `<svg>` element itself, and a place along a path (`offset-distance`), are recalculated on the main thread every frame, wherever on the page the element is and whether or not it is on screen:
  with six planets adrift, a page at rest recalculated style 660 times in four seconds on a 165 Hz screen, against 38 without them, and 55 once each motion stood on an HTML element around the drawing.
  To measure a page at rest, take the difference of `RecalcStyleCount` and `TaskDuration` of the DevTools protocol's `Performance.getMetrics` over a few seconds without scrolling, and without a `requestAnimationFrame` loop counting frames meanwhile: the loop forces a main frame every tick, and every running animation then recalculates style, composited or not.
  To find which animation it is, cancel them one at a time by `animationName` (`document.getAnimations()`).
- An animation that starts or ends costs the whole page, and one that only waits costs a layer.
  Each start and each end is a style pass over the page on the main thread, so two hundred parts that begin and end in their own moments are some sixty passes a second, though the browser runs every one of them on its own; and an animation has a layer of the compositor's from the moment it is made, through its delay and for as long as it fills.
  Gather the starts and the ends at a few moments, and take an animation off once it is over (`agents-play.ts`): the scene of the first screen came from 246 animations at once to some fifty, and to a half of the main thread's time.
- The speed a page is judged by (the largest paint) waits for text that comes in from `opacity: 0`, whatever the server sent: with the promise of the front page held back for its arrival it was at 6.5 seconds on a phone's profile, and at 1.2 with the words there from the first paint.
- A video's `poster` is fetched with the page however far down the video is, whatever its `preload` says.
  An `<img loading="lazy">` under the video is not.
- A `backdrop-filter` or a `filter` with a blur is worked out again for each frame in which something under it moved, which is every frame of a scroll.
  On a phone the lights, the panes and the header have none (the foot of `tokens.css`): a light that is a wide gradient needs no blur to be soft, and behind a pane there is nothing but light.
- Measure the pages with a browser that asks for English (`--accept-lang=en-US`).
  An address without a language answers in the browser's own, and the Korean one names `/?lang=ko` as its canonical address, which an audit of `/` run on a Korean machine reports as a fault of the page.
- When a token suddenly does nothing, check that the comment above it closed.
  A stray `*/` in a declaration block makes the parser skip to the next `;`, which swallows the declaration under it; the token is then undefined, every `var()` on it is invalid at computed-value time, and the property falls back to its initial value with nothing said anywhere.
  It looks exactly like a value that has no effect.
- A custom property that holds `var()` references has them substituted where it is *written*, not where it is used: `--glass-surface` on `:root` carries the tint `:root` had, and an element that redefines `--glass-tint` on itself changes nothing about it.
  A variant of such a value is its own token, not an override of a part of it.
- A heading's `scroll-margin-top` is added to the document's `scroll-padding-top` (`base.css`), not laid over it: a fragment lands at the sum of the two.
  The document's own clears the header, so a page sets only what it puts under the header itself; measured on the documentation, 72 + 12 px put the heading 84 px down.
  The outline's mark reads the same two values, so it agrees with where a link lands.
- A small round box with a number in it centres nothing.
  The line the text sits on is as tall as the page's line height, which is taller than a box the size of one line; a box that cannot hold its line puts the line at the top rather than the middle, and the number lands at the foot of the ring.
  Say `line-height: 1` so it fits, and remember that a fixed height splits a padding between both sides, so an optical lift there costs twice the padding it does in a box that grows with its text.
- Replacing a CSS module file wholesale can leave the Vite development server serving it as an empty module: the stylesheet itself is right (ask for it with `?direct`), but the default export has no class names and every `styles.x` comes out `undefined`, so elements render with no class at all and no error anywhere.
  Touching the file again invalidates it.
  Editing in place does not trigger it.
- A function in a language pack whose key begins with `use` reads to the linter as a React hook, and calling it inside a condition fails the check (`useHookAtTopLevel`).
  Name such a key for what it says, not `useSomething`.
- Biome rewrites `import "./x.css"` to `./x.js` (`useImportExtensions`).
  Style sheets that are imported for their side effect carry a `biome-ignore` for that; CSS modules are not affected.
- Adjacent expressions in JSX (`{host}{path}`) become separate text nodes with a comment between them in prerendered HTML.
  Write one template string when the text must be searchable as a whole.
- `--font-mono` has no Hangul: Pretendard is declared for the Hangul ranges only and sits in `--font-sans`.
  A Korean line set in the code face therefore splits in two, the Latin in a monospace and the Hangul in whatever the system offers.
  Only set code in `--font-mono` (an address, a path, a call, a digit); prose stays in `--font-sans`, however technical it looks.
- There is one theme and it is dark: `tokens.css` sets `color-scheme: dark` and every color is a single value.
  Nothing reads or writes `data-theme`.
  Large address fields, where used, carry their own light-surface text colors (`--color-*-invert`).
- Text reads from the left.
  What is centered says so in its own rule and is nearly always a header: the landing hero, a section title and its lead, the head of a page, the short pages (not found, bad address) and the header bar.
  Two things that are not headers: the pair of buttons under the authors section is centered, and the footer is not centered at all — its two halves sit at the two ends of the page.
- Headless Chrome will not make a window narrower than about 500 px; to check a phone width, load the page in a 390 px wide iframe.
- On a phone a press is not a decision.
  Every scroll of the page begins with `pointerdown`, and `pointercancel` follows once the browser takes the finger to scroll, so whatever a press on a box ends, a visitor scrolling past the box ends without meaning to: that is how the console on the front page came to stop for whoever scrolled down to it.
  End something on a touch only once the gesture says what it is, a finger that rests or one that goes sideways over a box that scrolls sideways.
  Touch events go on arriving while the page scrolls under the finger (`touchmove`, which can no longer be cancelled), where the pointer's events end at `pointercancel`, so the way a finger goes is read from them.
- To check a touch in headless Chrome, turn on `Emulation.setTouchEmulationEnabled` and draw the finger with `Input.dispatchTouchEvent`: a `touchStart`, a `touchMove` every frame or so, a `touchEnd`.
  That scrolls the page as a finger does, with the `pointercancel` and the `touchmove` events a phone sends.
  `Input.synthesizeScrollGesture` with `gestureSourceType: "touch"` arrived as a tap there (Chrome 158): no `touchmove`, and the page did not move.
  It is also bounded by the real window rather than the emulated viewport, and refuses a point outside it as `Position out of bounds`: start Chrome with a `--window-size` that holds the point.
- A reveal the scroll drives (`animation-timeline: view()`) runs backwards as well: a block it brought in sinks out again whenever the page goes back up through its range.
  A block taller than the screen spends a whole screen's scroll in its entry range, so on a phone a small scroll back fades it: that is how the console's window came to vanish and come back under a visitor reading it.
  Keep such reveals off what is read or watched for a while; the console's window has none, and its hand's play is its entrance.
- Headless Chrome is no measure of a smooth scroll.
  A `scrollBy({ behavior: "smooth" })` there started more than a second late, went in one step, or did not run at all while the scroller was off screen (Chrome 158).
  To check where a play that scrolls puts things, make the page's scrolls instant first, by wrapping `Element.prototype.scrollBy` and `scrollTo` to pass `behavior: "instant"`, and judge the motion itself on a device.
- The console's cards are taller in English than in Korean: in the narrowest column a title takes two lines and the badges two rows, so three English cards need some 80 px more than three Korean ones.
  The board's height (`--console-board-height`) is the fullest column of the play at the narrowest columns, and the play keeps to three cards a column, which a test checks: a fourth English card asks for a board some 6rem taller, which on a phone was judged too much.
  When the board's words or its moments change, step through the play at 390 px in each language and read `scrollHeight - clientHeight` of every `[data-cards]`, which must stay 0.
  Latin is drawn in the system's font (Pretendard covers Hangul only), but Arial and Verdana wrapped that column's cards the same as Segoe UI.
- The render bundle imports `pages/mount.tsx` statically while the client loads it lazily; the build warns that the dynamic import is ineffective in that bundle.
  It is meant to be.
- The fixture server's sign-in is one fact for the whole process, not a cookie: following `/auth/gh/login` signs the fixture person in for every browser that talks to it until it restarts or someone signs out.
- The server hydrates the page of an address only when `#skillcdn-data` is there and `data-prerendered` names the route; otherwise the browser renders afresh.
  A mismatch between what the server and the browser render shows up as a hydration warning in the console: check `useResource` gets the same answers on both sides.
