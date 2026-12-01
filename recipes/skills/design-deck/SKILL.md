---

name: design-deck
description: Making a presentation (slide deck) as one HTML file shown in the canvas, then handing it over as PDF or PPTX where the tools allow. Use it when the person asks for a deck, slides, a pitch or a talk, with or without a source text.
---

# A deck: HTML first, then the file they need

## First

1. Read the project's `DESIGN.md` and `tokens.css` if they exist and follow them: colours, fonts, spacing,
   voice. If there are none and the deck is more than a throwaway, offer the `design-md` skill first, or
   choose a quiet look and say so.
2. Ask only what you cannot guess: the audience, the time (it gives the slide count: about one slide per
   minute), the one thing they must remember, and where it will be shown (a screen, a printed handout).

## Structure

- One message per slide, written as a sentence ("Sales grew 18% in March"), not a topic ("Sales").
- Order: title, why now, three to five points, proof (a number, a chart, a quote), what happens next.
- At most 6 lines and 30 words on a slide; a number or a picture beats a list. Speaker notes go in a
  `<aside class="notes">` inside the slide, hidden on screen.

## The HTML file

Write one file `artefatti/<name>.html` with `write_file` and open it with `show_file`.

- Slides are `<section class="slide">` of 1280 x 720 px (16:9), scaled to the window with a CSS transform
  from one small piece of script that sets `--scale`; arrow keys and a click move between slides; the
  slide number is in the URL hash so a reload keeps the place.
- Take colours, fonts and sizes from `tokens.css` variables (copy them into a `<style>` block when the
  file must stand alone). Title 48-64 px, body at least 28 px, nothing under 20 px, margins 64 px.
- Contrast: text 4.5:1 on its background, large text 3:1. On a photo, put a solid or gradient layer under
  the text.
- A print rule so the deck prints well: `@page { size: 1280px 720px; margin: 0 }`, and in `@media print`
  every `.slide` is `break-after: page` with no scaling or transform.
- Images: use files of the project, or `image_generation` for pictures that are plainly illustrations; give
  every image an `alt`. Never a stock look with empty gradients as decoration.
- Charts as inline SVG with direct labels, not a legend far away.
- Light animation only through the `design-motion` skill (one entrance per slide at most).

## Look before you hand over

- `canvas_look` on the file at slide 1, a dense slide, and the last one. Fix text that overflows, uneven
  margins, an orphan word on its own line.
- Run the `design-critique` skill on it.

## PDF and PPTX

1. Ask for the format only if the person did not say. PDF is the safe one: it looks the same everywhere.
2. Call `convert_file` with `check: true` on the HTML file to see which targets exist on this machine. If
   one is offered for the format asked, run it, then `show_file` on the result and compare a page with the
   HTML.
3. If there is none, say so plainly. The PDF is then made by the person with the page's print command
   (the print rule above makes one slide per page). A PPTX cannot be made faithfully from HTML: offer the
   PDF, or to rebuild the slides as a document of the office editor where it exists, and tell them that
   animations and some layout will not survive.
4. Never say a file was made if `convert_file` did not report it.

## Checklist

- [ ] One message per slide; titles are sentences.
- [ ] Body text at least 28 px; contrast checked.
- [ ] Follows `DESIGN.md`; looked at with `canvas_look`.
- [ ] Prints one slide per page.
- [ ] The person knows which formats were really made and what was lost.
