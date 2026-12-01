---

name: design-dashboard
description: Making a dashboard, a report page or a set of charts and key numbers as an HTML artifact in the canvas. Use it when the person asks to see their data (sales, tasks, measurements, finances) as a board of numbers and charts, or to redesign one.
---

# Dashboards

A dashboard answers a few questions at a glance. Decide the questions first, then draw.

## First

1. Read `DESIGN.md` and `tokens.css` if the project has them and follow them; the chart colours come from
   the accent and status tokens.
2. Get the data: a file of the project (`read_file`; for a big CSV read the head and the size first), or
   numbers the person gave. If you have none, use clearly labelled sample data ("Sample data" badge in the
   page) and say so. Never present invented numbers as real.
3. Write down in two lines: who looks at it, how often, and the three decisions it helps with. Anything
   that helps none of them is left out.

## Layout

- Top row: 3-5 **key numbers** (the big value 32-40 px, a label 13-14 px, the change against the period
  before with an arrow shape and a sign, never colour alone). Most important first, top left.
- Below: one **main chart** (wide, about 2/3) and one or two supporting ones; then a **table** of the
  detail, sortable if a small script is enough.
- Filters (period, group) in one row above, with a visible current choice. Defaults that show the latest
  period.
- Grid: 12 columns on wide screens, 2 on a tablet, 1 on a phone (stack in the order of importance). Card
  padding 16-24 px, gap 16 px.

## Charts

- Choose by question: change in time = line; compare amounts = horizontal bars sorted by value; parts of
  a whole = a stacked bar or at most 5 slices (otherwise bars); relation of two numbers = scatter.
  No 3D, no dual axes, no pie for more than five parts.
- Bars start at zero. Lines may not, but the axis then says so. Label directly on the end of lines and
  bars instead of a far legend; at most 5 series, each also distinguishable by something other than hue
  (a dash, a marker or a label).
- Draw them as inline SVG written by hand or computed in a small script from the data; no libraries from
  the internet. Axis text at least 12 px, gridlines faint (1 px, the `--line` token), at most 5 ticks.
- Numbers: thousands separators and units in the person's language (`toLocaleString`), 0-1 decimals,
  currency symbols where they apply, dates in the local order.
- Every chart has a title that says the finding ("Sales rose in the last 3 months"), and a text
  alternative: an `aria-label` or a visually hidden table with the values.

## Colour and states

- One accent for what matters, neutrals for the rest; green/amber/red only for real status, with a word
  or an icon next to it. Test chart colours against the card background at 3:1 and for colour-blind
  readers (not red against green alone).
- Show loading, empty ("No data for this period") and error states; a number with no data shows a dash,
  never 0.

## The file

`write_file` to `artefatti/<name>.html`, then `show_file`. A single file, own CSS in a `<style>` that uses
the tokens; data inline in a `<script type="application/json">` so the person can replace it. Add a line
under the title with the date of the data.

## Look and check

`canvas_look` at wide and phone widths; check that no label overlaps, numbers fit their card, the table
scrolls inside its own box. Then the `design-critique` skill.

## Checklist

- [ ] The three questions are answered in the first screen.
- [ ] Sample data is labelled; real data has its date.
- [ ] Bars start at zero; chart titles say the finding; direct labels.
- [ ] Status never by colour alone; contrast 3:1 on chart marks, 4.5:1 on text.
- [ ] Phone layout stacks in order of importance.
