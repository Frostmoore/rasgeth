---

name: design-email
description: Making an HTML email (newsletter, announcement, receipt, invitation) that holds up in email clients - table layout, inline styles, safe fonts, a plain-text version. Use it when the person asks to design or restyle an email to be sent, not when answering their mail.
---

# HTML email that survives the inbox

Email clients are far poorer than browsers: many ignore `<style>` blocks, flexbox, grid, web fonts,
`position`, and some (Outlook for Windows) draw with a word processor's engine. So build old-style and
test by looking.

## First

1. Read `DESIGN.md` and `tokens.css` if the project has them and follow them, but translate: variables do
   not work in email, so write the real hex values into the HTML. Fonts: the stack from `DESIGN.md` with
   a safe fallback ending in `Arial, sans-serif`; do not rely on a web font.
2. Know: who receives it, the one action, and the subject. If sending is wanted, the mail tools handle it
   (`mail_draft`, and `mail_send` always asks the person); do not send anything yourself on your own.

## Structure

- One column, 600 px wide, centred, inside a full-width table with the background colour. Under 102 KB of
  HTML in total (larger mails get clipped by some clients).
- Everything in `<table role="presentation" cellpadding="0" cellspacing="0" border="0">`. Spacing with
  `padding` on `<td>`, never margins. Width as attribute and style. Two columns only as stacked tables that
  fall to one column on a phone with a small `@media (max-width: 480px)` block, which is a bonus and not
  needed for the layout to work.
- **Styles inline** on every element; keep a `<style>` block only for the phone rules and dark mode.
- Pre-header: the first hidden line of text (a short summary, 40-90 characters) in a `<div>` with
  `display:none; max-height:0; overflow:hidden`.
- Order: logo (small), headline, one short paragraph, **one button**, supporting content, a footer with who
  sends it and why the person gets it, plus the way to unsubscribe if it is a bulk mail (the sender's
  system fills the real link: put a clearly marked placeholder, never an invented address).

## Rules of the pieces

- **Text** 16 px (never below 14), line height 1.5, dark grey on white or the reverse at 4.5:1 or more;
  headline 24-28 px. Left aligned.
- **Button**: a table cell with a background colour and a link inside it (not an image), at least 44 px
  high and 200 px wide, a bold 16 px label of a verb ("Confirm your seat"). Add a plain text link under it
  for clients that block styling.
- **Images**: `<img>` with `width` and `height` attributes, `style="display:block;border:0"`, a real `alt`
  that works when images are blocked, and a background colour behind it. Never put the whole message or the
  button in a picture. Twice the pixel size (600 wide shown at 300) for sharp screens; PNG or JPEG only (no SVG, no GIF
  that hides the message in a later frame).
- **Links**: written out with `https`; the visible text says where it goes; colour set inline and
  underline kept.
- **Dark mode**: transparent PNG logos get a light edge; avoid pure white boxes that turn into glare; add
  `<meta name="color-scheme" content="light dark">` and test by eye.
- No JavaScript, forms, video, `background-image` as a must, or CSS variables.

## Plain text

Always write the `.txt` version too: same content, links as full addresses on their own lines, 70
characters per line. Save both: `artefatti/<name>.html` and `artefatti/<name>.txt` with `write_file`.

## Look

`show_file` the HTML and `canvas_look` at 600 px and at 360 px. Say honestly: the canvas draws with a browser,
so the inbox may differ, especially Outlook for Windows; list the three places most likely to differ
(rounded corners and background images are the usual ones, and they degrade to square and flat).
Then run the `design-critique` skill.

## Checklist

- [ ] 600 px table layout, inline styles, real hex values, safe font fallback.
- [ ] One button, bulletproof (a cell, not an image), 44 px high.
- [ ] Every image has `alt`, size and a background; the mail reads with images off.
- [ ] Pre-header, plain-text version, a footer with the reason and the unsubscribe placeholder.
- [ ] Under 102 KB; contrast 4.5:1; follows `DESIGN.md`.
