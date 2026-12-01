---

name: design-social
description: Making social media graphics - single posts, carousels, stories and posters - as HTML at the exact pixel size, looked at in the canvas and exported to PNG. Use it when the person asks for a post, a carousel, a story, a cover, a flyer or a poster.
---

# Posts, carousels and posters

## First

1. Read `DESIGN.md` and `tokens.css` of the project if they exist and follow them (colours, fonts, voice,
   logo). Without them, choose two colours and one font family and keep to them through the whole set.
2. Know: the platform or the print size, the one message, the action (visit, save, come), and the text
   the person wants word for word (prices, dates, address, names are theirs: never change or invent them).

## Sizes (pixels)

| Use                                      | Size                     |
| ---------------------------------------- | ------------------------ |
| Square post                              | 1080 x 1080              |
| Portrait post / carousel                 | 1080 x 1350              |
| Story, vertical video cover              | 1080 x 1920              |
| Wide link picture                        | 1200 x 630               |
| Poster A3 / A4 at 100 dpi (screen proof) | 1169 x 1654 / 827 x 1169 |

Keep text and faces out of the outer 6% of a post and out of the top 250 and bottom 340 px of a story,
where the app puts its own bars.

## Design rules

- **One idea per piece.** A headline of at most 8 words, set big: 80-120 px on a 1080 px canvas, never
  under 40 px for anything that must be read, 28 px for fine print.
- **Three levels**: headline, one supporting line, the action. Everything else is out.
- Contrast 4.5:1 for text (3:1 over 60 px). On a photo put a solid colour or a dark gradient under the
  text; never text over a busy area.
- Margins at least 64 px; align to one grid and one left edge; spacing from the `DESIGN.md` scale.
- At most two typefaces and two weights; the same colour roles on every piece of a set.
- Pictures: the person's own files, or `image_generation` for illustrations. No real person or logo that is
  not the person's; no faked screenshots, reviews or numbers.
- Posters: a hero image or shape, the title, date and place big, then details; a QR or an address as text
  only if the person gave it.

## Carousels

- 5-8 slides. Slide 1: the hook (a promise or a question) with the headline big. Middle: one point per
  slide, same layout each time. Last: a summary and the action. Keep the same margin and the position of
  headline and page number on every slide (a "2/6" in the corner).
- A shape or a line that runs across the edge of one slide into the next invites the swipe.

## The file and the export

1. One HTML file per piece, or one file with `<section>` elements of the exact size, written with
   `write_file` into `artefatti/<set>/`. Inline CSS reading the tokens; fonts the project has or `system-ui`.
2. `show_file`, then `canvas_look` on the file at its real size; check the safe areas and that nothing is
   cut.
3. For PNG: `browser_open` the file and `browser_screenshot` at the exact size when the browser tools are
   available. If they are not, say the files are HTML and that the person can export from the page with the
   browser's screenshot; do not claim PNG files exist.

## Text

Write the caption and hashtags only if asked: first line a hook, then 2-3 short lines, a clear action,
at most five specific hashtags. In the person's language and voice.

## Checklist

- [ ] Exact size for the platform; safe areas respected.
- [ ] One message, three levels; headline readable at thumbnail size (look at it at 200 px wide).
- [ ] Contrast checked; no text over busy areas.
- [ ] The person's facts untouched; nothing invented.
- [ ] A set looks like one family; follows `DESIGN.md`.
