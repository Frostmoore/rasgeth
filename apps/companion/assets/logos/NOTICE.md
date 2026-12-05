# Logos used in Rasgeth

Only logos whose licence allows it, verified one by one on the official source (2026-12-05).
Everything else keeps our own drawn icon (`src/icons.tsx`). The table in `src/logos.ts` is the
single list; `test/logos.test.ts` fails if a used logo has no entry here or its file is missing.
The same files and this notice are in `apps/companion/assets/logos/`.

## Used

### godot (file `godot.svg`)
- What: Godot Engine logo (the robot head, `icon.svg` of the 4.4 branch).
- Source: https://github.com/godotengine/godot/blob/4.4/icon.svg
- Licence: Creative Commons Attribution 4.0 International (CC BY 4.0),
  https://creativecommons.org/licenses/by/4.0/ . `LOGO_LICENSE.txt` in the same repository:
  "Godot Engine Logo, Copyright (c) 2017 Andrea Calabro. This work is licensed under the Creative
  Commons Attribution 4.0 International license"; https://godotengine.org/press/ says the logos are
  CC BY 4.0 and may be used in a project's credits or website, never implying endorsement.
- Attribution shown: «Godot Engine logo by Andrea Calabro, CC BY 4.0 (godotengine.org/press).»
  at the bottom of the Connections page (web) and of the Connections page in the app.
- Changes: none (the file is the original SVG).

## Not used (our drawn icon stays)

| id | Why not |
| --- | --- |
| pixelorama | The repository (https://github.com/Orama-Interactive/Pixelorama) says the project is MIT; no statement about the logo's own licence was found, so it is not verified. |
| blender | blender.org/about/logo could not be read (blocked); Blender's logo is a trademark of the Blender Foundation. Not verified. |
| libreoffice | https://www.libreoffice.org/about-us/licenses/ : the logos and icons are trademarks and subject to copyright; use only under The Document Foundation's trademark policy. No permissive licence. |
| ffmpeg | https://ffmpeg.org/legal.html : only says FFmpeg is a trademark of Fabrice Bellard; no licence for the logo. |
| scribus | scribus.net refuses automated reading; no logo licence found. Not verified. |
| krita | https://krita.org/en/about/press/ gives the software's licence (GPL 3) but none for the logo or mascot. |
| inkscape | inkscape.org/about/branding refuses automated reading; no logo licence found. Not verified. |
| gimp | Not shown in our pages. |
| fal, meshy, tripo, openai, elevenlabs | Trademarks of cloud services without an explicit permissive licence for third parties. |
