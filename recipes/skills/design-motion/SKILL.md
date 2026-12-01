---

name: design-motion
description: Adding light CSS animations to artifacts, landing pages and slide decks - entrances, hover and focus feedback, progress, small loops - kept cheap and switched off by prefers-reduced-motion. Use it when the person asks to animate, bring to life or add transitions to something already designed.
---

# Motion that helps, in CSS only

Motion explains (what changed, where to look, what happened) or it is left out. Start from the work as it
stands: no layout change, only motion added.

## First

1. Read `DESIGN.md` for a motion section (durations, easing) and use its values; read `tokens.css` for
   motion variables. If none exist, use the defaults below and offer to add them to the file.
2. Open the target with `read_file` and decide which few things move: the first screen's entrance, the
   one primary action, state changes. Not everything.

## Defaults

| Purpose                          | Duration                  | Easing                        |
| -------------------------------- | ------------------------- | ----------------------------- |
| Hover, focus, press              | 120-180 ms                | `ease-out`                    |
| Open / close, a toast, a menu    | 200-300 ms                | `cubic-bezier(.2, .8, .2, 1)` |
| Entrance of a section or a slide | 400-600 ms                | `cubic-bezier(.2, .8, .2, 1)` |
| Leaving                          | about 60% of the entrance | `ease-in`                     |
| A loop (a pulse, a spinner)      | 1.2-2 s                   | `linear` or `ease-in-out`     |

- Animate only `transform` and `opacity` (cheap on every device); not `width`, `height`, `top`, `left`,
  `box-shadow` or `filter` blur.
- Distances small: slide up 8-24 px, scale from 0.96, never across the screen.
- Stagger a list by 40-80 ms per item, at most 6 items, then the rest together.
- One idea per screen: a single entrance moment, then calm. No looping motion near text people read, none
  that lasts more than 5 seconds, nothing that flashes more than 3 times a second.

## Patterns (write these as plain CSS)

- **Entrance**: elements start `opacity: 0; transform: translateY(16px)` and get a class that goes to the
  final state; set the class with a small script on load or with `IntersectionObserver` as they scroll in.
  The final state is the page's normal state, so with scripts off nothing stays hidden: put the hidden
  start state behind a `.js` class that the script adds.
- **Button and card feedback**: `transition: transform 150ms ease-out, background-color 150ms`; hover lifts
  by 2 px, press goes to 0.98 scale. Hover effects also apply on `:focus-visible`.
- **Slide change in a deck**: fade plus a 24 px move of 300 ms between `.slide`s; no spinning, no cubes.
- **Progress and skeletons**: a bar growing with `transform: scaleX()` and `transform-origin: left`; a
  skeleton shimmer is a slow gradient moved with `transform`.
- **Numbers**: do not count up unless the number is the point; if so, 800 ms and the final value is in the
  HTML.

## Respect the person: reduced motion

Always include, once, at the end of the stylesheet:

```
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
    scroll-behavior: auto !important;
  }
}
```

and make sure the page reads and works with that rule on: nothing may depend on an animation having
played (no content that appears only at the end of one). A looping or auto-playing thing longer than 5
seconds also gets a pause control.

## Check

- `show_file` and `canvas_look`: motion is not visible in a still picture, so also read the CSS again and
  state the properties, durations and delays you used.
- Check the first paint without the animation class: the content is readable.
- Run `design-critique` if the work is being handed over.

## Checklist

- [ ] Only `transform` and `opacity` move; durations from `DESIGN.md` or the table.
- [ ] A reduced-motion block is present and the page still works with it.
- [ ] No content hidden when scripts or animations do not run.
- [ ] No loop over 5 seconds without a pause; no flashing.
- [ ] Told the person which things move and how to turn each off.
