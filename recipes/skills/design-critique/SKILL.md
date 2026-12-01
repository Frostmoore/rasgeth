---

name: design-critique
description: A critique of a design (a page, an artifact, a deck, an email, a poster) in five dimensions - hierarchy, legibility and contrast, coherence with DESIGN.md, spacing, accessibility - done before handing it over, with fixes applied. Use it before delivering any design work, or when the person asks "what do you think of this look" or "does it work".
---

# Critique before you hand over

Critique what you can see, not what you meant. Never grade your own work from memory of the code.

## Look first

1. Read `DESIGN.md` and `tokens.css` if the project has them: they are the rules you judge against.
2. Get a picture: `canvas_look` with the file's `path` (a page at wide and narrow width, a deck at its first,
   a dense and its last slide, a poster at its size). A live site: `browser_open` then `browser_screenshot`.
   Then also read the source (`read_file`) for what a picture cannot show.
3. Squint test: look at the picture small (`width` 256 in `canvas_look`). What do you still see first?

## The five dimensions

Score each 1 (broken), 2 (weak), 3 (good), and note the evidence.

1. **Hierarchy**: one clear first thing, then a second, then the rest. Sizes step by at least 1.25x between
   levels; one primary action per view; the eye path follows the reading order. Fails when two things
   shout, or when the headline is not the biggest or darkest text.
2. **Legibility and contrast**: body text 16 px or more (slides 28 px, posters by distance); line length
   45-75 characters; line height at least 1.4; contrast 4.5:1 for text, 3:1 for large text (24 px, or 19
   px bold), icons, borders of controls and chart marks. Compute the ratio from the real hex values
   (relative luminance), do not guess; list the failing pairs with their ratios. Text over images has a
   solid or gradient layer.
3. **Coherence with `DESIGN.md`**: colours, fonts, sizes, radius and spacing come from the tokens; list every
   value in the work that is not in the file. No `DESIGN.md`: judge inner coherence (the same thing looks
   the same everywhere; at most 2 families, about 5 sizes, 1 accent) and say a `DESIGN.md` would help
   (`design-md`).
4. **Spacing**: a rhythm from one scale (4/8 px steps); space between groups bigger than inside them;
   equal margins and alignment on one left edge; nothing touching an edge or another thing; no orphan
   words or lonely one-word lines; the same gap between the same kind of things.
5. **Accessibility**: one `<h1>` and headings in order; `alt` on images (empty for pure decoration);
   labelled form fields; links and buttons distinguishable without colour and with a visible
   `:focus-visible`; touch targets 44 px; works with the keyboard in a logical order; no information by
   colour alone; text can be enlarged to 200% without loss; motion off with `prefers-reduced-motion`;
   page `lang` set.

## The report

Write it in the person's language, compact:

- A one-line verdict ("ready", "ready after the fixes below", "needs a rethink") and the weakest dimension.
- For each dimension: score, one or two findings with the place ("hero button label, 3.1:1 on the
  accent"), and the exact fix.
- Fixes ordered by effect: first what stops someone reading or acting, then looks.

## Then fix

When the work is yours or the person asked for it, apply the fixes with `edit_file`, look again with
`canvas_look`, and report what changed and the new scores. Do not restyle what was fine; do not change the
person's words or the `DESIGN.md` itself without asking (if the rules are what is wrong, say so).

## Checklist

- [ ] A real picture was looked at, at least two sizes.
- [ ] Contrast ratios computed from real values, failing pairs listed.
- [ ] Every point of the report has a place and a fix.
- [ ] Fixes applied and checked, or listed for the person to choose.
