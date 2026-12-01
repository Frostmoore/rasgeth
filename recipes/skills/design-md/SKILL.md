---

name: design-md
description: Making or updating the project's DESIGN.md (and its tokens.css) - the one page that says how the project looks - from a website, a screenshot or a description. Use it when the person asks for a style guide, a design system, "make it look like this site", or before any other design work in a project that has no DESIGN.md yet.
---

# DESIGN.md: how the project looks, in one file

`DESIGN.md` sits at the root of the project and is read first by every design skill. `tokens.css` sits next
to it and holds the same values as CSS variables, so a page or an artifact can use them directly. The two
must never disagree: when you change one, change the other.

## Before you write

1. Read `DESIGN.md` and `tokens.css` if they exist (`read_file`). If they do, you are **updating**: change
   only what the person asked, keep the rest and the order of the sections, and say what changed.
2. Find the source of the look:
   - **A site**: `browser_open` the address, then `browser_screenshot` (top of the page, and one lower
     section) and `browser_read` for the text. Read the real values from the page's CSS when you can
     (`fetch` the stylesheet); otherwise take them from the screenshot by eye and mark them "approximate".
   - **A screenshot or an image**: `view_image` it. Name the colours you see by role (page, surface, text,
     accent), not by guess of a brand.
   - **A description**: ask at most three questions (who it is for, the mood in three words, any colour or
     font that must stay), then decide the rest yourself. Do not ask about things you can choose.
3. Look at what the project already has (CSS files, a logo, a theme file) and keep those values: an
   existing colour beats a new one.

## What DESIGN.md contains

Write it in the person's language, short, with these sections in this order. Use real values, never
"nice blue".

1. **Voice and mood**: three adjectives, one sentence on who it is for, one thing the design never does.
2. **Colour**: tokens with a role and a value in hex: `--bg`, `--surface`, `--text`, `--text-dim`,
   `--line`, `--accent`, `--accent-text` (text on the accent), `--ok`, `--warn`, `--err`. Give a light and
   a dark set. Check each text/background pair: body text at least 4.5:1, large text (24 px, or 19 px bold)
   and icons at least 3:1. Write the ratio you measured next to the pair.
3. **Type**: one family for headings and one for text at most, with a fallback stack (`system-ui,
   sans-serif` if no font file is in the project). A scale with real sizes: 12, 14, 16 (body), 20, 28, 40,
   56 px; line height 1.5 for text and 1.1-1.25 for headings; line length 60-75 characters.
4. **Space**: a 4 px base and the steps you use: 4, 8, 12, 16, 24, 32, 48, 64, 96.
5. **Shape and depth**: radius values (for example 4, 8, 16, full), border width, at most two shadows,
   written out.
6. **Components**: for button, input, card, badge and link: size (height at least 40 px, 44 px for touch),
   padding, radius, the states (hover, focus, disabled), and what the primary one looks like. One primary
   action per view.
7. **Layout**: the content's maximum width, the grid (columns and gutter), and the breakpoints (for example
   640, 1024).
8. **Images and icons**: the style (photo, flat, line), the stroke width of icons, never emoji as icons.
9. **Motion**: durations (150 ms for state changes, 300 ms for entrances), the easing, and that
   `prefers-reduced-motion` turns it off.
10. **Do and don't**: five lines at most, taken from what you saw in the source.

## tokens.css

```
:root { --bg: ...; --surface: ...; ... --space-1: 4px; --radius-1: 8px; --font-body: ...; }
@media (prefers-color-scheme: dark) { :root { --bg: ...; ... } }
```

Same names as in `DESIGN.md`, a light set in `:root` and the dark one in the media query. No selectors for
components: only variables.

## Finish

- Write both files with `write_file` (or `edit_file` when updating), then `show_file` on `DESIGN.md`.
- Never copy a site's text, images, logo or font files: take measurements and roles, not content. If the
  source is a brand's site, make a look _inspired by its proportions and mood_, with your own colours and
  words, unless the person says the project is that brand's own.
- Tell the person: what source you used, which values are approximate, which text/background pairs you
  checked, and what you left out.

## Checklist

- [ ] Every value is concrete (hex, px, ms).
- [ ] Light and dark sets, with contrast ratios written for the text pairs.
- [ ] `tokens.css` has the same names and values as the file.
- [ ] Nothing copied from the source except measurements.
- [ ] The person's language, under about 150 lines.
