---

name: design-landing
description: Making a landing page, a web page or a clickable web or mobile prototype as an HTML artifact in the canvas. Use it when the person asks for a landing page, a home page, a product page, a sign-up page or a mock-up of an app screen to look at and try.
---

# Landing pages and prototypes

## First

1. Read `DESIGN.md` and `tokens.css` of the project, if they exist, and follow them. No `DESIGN.md`: offer
   `design-md` (a few minutes) or pick a restrained look and write down the choices you made at the end.
2. Know the one action the page exists for (sign up, buy, write, download). If the person has not said,
   ask. Every section must serve it.

## Page structure (in this order, drop what is not needed)

1. **Hero**: a headline of at most 10 words that says what it is and for whom, one line under it, one
   primary button, one quiet secondary link. A picture or a product view on the side or below.
2. **Proof**: three numbers, logos of real customers the person gave you, or one quote. Never invent
   customers, numbers or quotes: use clear placeholders ("[number]") and say they are placeholders.
3. **How it works / benefits**: three items, each a short title and one sentence.
4. **Detail**: one or two sections with a picture and a paragraph, alternating sides on wide screens.
5. **Questions**: four to six, short answers.
6. **Final call**: the same action as the hero, repeated, then a quiet footer.

Write the real text yourself in the person's language: no lorem ipsum, no "Welcome to".

## The file

One file `artefatti/<name>.html` written with `write_file`, opened with `show_file`. Own CSS goes in a
`<style>` block that reads the variables of `tokens.css` (copy the `:root` block in when the file must be
alone). No external fonts, scripts or images from the internet: files of the project, inline SVG, or
`image_generation` for illustrations.

- Mobile first: design the 360 px width, then widen with `min-width` queries at 640 and 1024 px. Content
  maximum width 1100-1200 px, centred; side padding 16 px on a phone, 32 px on wide screens.
- Type: body 16-18 px, headline 40-56 px on wide screens and 30-36 px on a phone (use `clamp()`), line
  height 1.5 / 1.15.
- Spacing from the `DESIGN.md` scale; sections 64-96 px apart (48 on a phone), more space between groups
  than inside them.
- Buttons at least 44 x 44 px; the primary one the only filled one in the view; visible `:focus-visible`
  outline (2 px, 3:1 against its surroundings).
- Real semantics: one `<h1>`, `<header>`, `<main>`, `<section>` with headings, `<nav>`, `<footer>`,
  `<button>` for actions and `<a>` for links, `alt` on pictures, form fields with `<label>`.
- Dark theme with `prefers-color-scheme` if `tokens.css` has a dark set.
- Forms in a prototype do nothing real: a small script may show a "thank you" state, never send data.

## A prototype of an app screen

- Wrap the screen in a 390 x 844 px frame (a plain rounded rectangle, no device brand) centred on the page,
  and make two or three screens reachable with real links or buttons (a small script toggles `hidden`).
- Touch targets 44 px; bottom navigation with at most five items, each with an icon _and_ a label; the
  safe space at the bottom 24 px.
- Show the states a screen really has: empty, loading, error, one filled. Mention which ones you drew.

## Look and check

- `canvas_look` on the file at a wide and then a narrow width; fix overflow, wrapped buttons, tiny text.
- Run the `design-critique` skill. Animations only through `design-motion`.

## Checklist

- [ ] One action, repeated in hero and end; one primary button per view.
- [ ] No invented proof; placeholders are marked.
- [ ] 360 px works without sideways scrolling; targets 44 px.
- [ ] Contrast 4.5:1 text, 3:1 large text and controls; focus visible.
- [ ] Follows `DESIGN.md`; real text in the person's language.
