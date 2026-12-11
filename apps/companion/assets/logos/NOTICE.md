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

## Service logos from simple-icons

The SVG paths of the service logos in `src/brands.tsx` come from simple-icons (CC0 1.0 for the data);
each logo is still a trademark of its owner, so the owners' brand guidelines decide how it may be shown.
Checked one by one on 2026-12-11. Rules in the code: the logo identifies the service in an integrations list
(nominative use), unmodified, never implying endorsement. Colour rule: the official colour only where the
guidelines allow it and it stands 3:1 on the panel of the theme, otherwise plain monochrome (white on dark,
black on light), never a tint in between (`brandFill`). Pages that could not be read, or say nothing about
third parties, are «not verified» and get the safe option (monochrome). Removed brands keep our generic drawn
icon. The app (`apps/companion`) has no copy of these logos. `test/brands.test.ts` fails if a brand has no row.

| slug | brand | guidelines | decision | colour rule | checked |
| --- | --- | --- | --- | --- | --- |
| airtable | Airtable | none in simple-icons | Not verified (guidelines unreadable or silent): monochrome. Could not be read or says nothing on third-party use; treated as the safe option. | monochrome | 2026-12-11 |
| anthropic | Anthropic | none in simple-icons | Not verified (guidelines unreadable or silent): monochrome. Could not be read or says nothing on third-party use; treated as the safe option. | monochrome | 2026-12-11 |
| apple | Apple | none in simple-icons | Removed (generic drawn icon). Apple's guidelines for third parties: the Apple logo and other Apple icons may not be used without an express written licence (https://www.apple.com/legal/intellectual-property/guidelinesfor3rdparties.html). | - | 2026-12-11 |
| asana | Asana | https://asana.com/brand | Official colour if 3:1 on the panel, else plain monochrome. Partners may use the assets unmodified, with no implied endorsement; the symbol is always coral. | colour | 2026-12-11 |
| atlassian | Atlassian | https://atlassian.design/foundations/logos | Not verified (guidelines unreadable or silent): monochrome. Could not be read or says nothing on third-party use; treated as the safe option. | monochrome | 2026-12-11 |
| binance | Binance | none in simple-icons | Not verified (guidelines unreadable or silent): monochrome. Could not be read or says nothing on third-party use; treated as the safe option. | monochrome | 2026-12-11 |
| bitwarden | Bitwarden | https://bitwarden.com/brand | Not verified (guidelines unreadable or silent): monochrome. Could not be read or says nothing on third-party use; treated as the safe option. | monochrome | 2026-12-11 |
| brave | Brave | https://brave.com/brave-branding-assets | Not verified (guidelines unreadable or silent): monochrome. Could not be read or says nothing on third-party use; treated as the safe option. | monochrome | 2026-12-11 |
| claude | Claude | none in simple-icons | Not verified (guidelines unreadable or silent): monochrome. Could not be read or says nothing on third-party use; treated as the safe option. | monochrome | 2026-12-11 |
| clickup | ClickUp | none in simple-icons | Not verified (guidelines unreadable or silent): monochrome. Could not be read or says nothing on third-party use; treated as the safe option. | monochrome | 2026-12-11 |
| cloudflare | Cloudflare | https://www.cloudflare.com/trademark/ | Removed (generic drawn icon). Logo use requires Cloudflare's written permission (only web badges are exempt). | - | 2026-12-11 |
| coinbase | Coinbase | none in simple-icons | Not verified (guidelines unreadable or silent): monochrome. Could not be read or says nothing on third-party use; treated as the safe option. | monochrome | 2026-12-11 |
| deepseek | DeepSeek | none in simple-icons | Not verified (guidelines unreadable or silent): monochrome. Could not be read or says nothing on third-party use; treated as the safe option. | monochrome | 2026-12-11 |
| discord | Discord | https://discord.com/branding | Official colour if 3:1 on the panel, else plain monochrome. Logo may be used in colour, black or white, unaltered, digital use only, no implied sponsorship. | colour | 2026-12-11 |
| dropbox | Dropbox | none in simple-icons | Not verified (guidelines unreadable or silent): monochrome. Could not be read or says nothing on third-party use; treated as the safe option. | monochrome | 2026-12-11 |
| facebook | Facebook | https://about.meta.com/brand/resources/facebook/logo | Removed (generic drawn icon). Meta marks only as the guidelines provide or with Meta's permission; no recolouring, so a monochrome version is not covered either. | - | 2026-12-11 |
| github | GitHub | https://github.com/logos | Plain monochrome (white on dark, black on light). Integration use allowed; only white or black (rarely grey or green); no colour changes; less prominent than our own name. | monochrome | 2026-12-11 |
| gitlab | GitLab | https://about.gitlab.com/handbook/marketing/corporate-marketing/brand-activation/trademark-guidelines/ | Not verified (guidelines unreadable or silent): monochrome. Could not be read or says nothing on third-party use; treated as the safe option. | monochrome | 2026-12-11 |
| gmail | Gmail | none in simple-icons | Removed (generic drawn icon). Google product icons need permission through the Partner Marketing Hub. | - | 2026-12-11 |
| google | Google | https://about.google/brand-resource-center/brand-elements/ | Removed (generic drawn icon). Google logo and G are not for business use or anything implying endorsement. | - | 2026-12-11 |
| googlecalendar | Google Calendar | none in simple-icons | Removed (generic drawn icon). Google product icons need permission through the Partner Marketing Hub. | - | 2026-12-11 |
| googledrive | Google Drive | none in simple-icons | Removed (generic drawn icon). Google product icons need permission through the Partner Marketing Hub. | - | 2026-12-11 |
| googlegemini | Google Gemini | none in simple-icons | Removed (generic drawn icon). Google product icons need permission through the Partner Marketing Hub. | - | 2026-12-11 |
| googlemaps | Google Maps | none in simple-icons | Removed (generic drawn icon). Google product icons need permission through the Partner Marketing Hub. | - | 2026-12-11 |
| homeassistant | Home Assistant | https://design.home-assistant.io/#brand/logo | Not verified (guidelines unreadable or silent): monochrome. Could not be read or says nothing on third-party use; treated as the safe option. | monochrome | 2026-12-11 |
| hubspot | HubSpot | https://www.hubspot.com/style-guide | Removed (generic drawn icon). The brand page says its resources are for internal HubSpot use; no third-party licence. | - | 2026-12-11 |
| huggingface | Hugging Face | https://huggingface.co/brand | Official colour if 3:1 on the panel, else plain monochrome. Page offers the official assets (standard and monochrome) for use in projects; no conditions stated. | colour | 2026-12-11 |
| icloud | iCloud | none in simple-icons | Removed (generic drawn icon). Apple-owned icon; same Apple guidelines as Apple. | - | 2026-12-11 |
| imessage | iMessage | none in simple-icons | Removed (generic drawn icon). Apple-owned icon; same Apple guidelines as Apple. | - | 2026-12-11 |
| instagram | Instagram | https://about.meta.com/brand/resources/instagram | Removed (generic drawn icon). Same Meta rule (the page redirected; the Meta policy applies to all its brands): permission needed, no recolouring. | - | 2026-12-11 |
| intercom | Intercom | https://www.intercom.com/press | Not verified (guidelines unreadable or silent): monochrome. Could not be read or says nothing on third-party use; treated as the safe option. | monochrome | 2026-12-11 |
| linear | Linear | none in simple-icons | Not verified (guidelines unreadable or silent): monochrome. Could not be read or says nothing on third-party use; treated as the safe option. | monochrome | 2026-12-11 |
| matrix | Matrix | none in simple-icons | Not verified (guidelines unreadable or silent): monochrome. Could not be read or says nothing on third-party use; treated as the safe option. | monochrome | 2026-12-11 |
| mistralai | Mistral AI | none in simple-icons | Not verified (guidelines unreadable or silent): monochrome. Could not be read or says nothing on third-party use; treated as the safe option. | monochrome | 2026-12-11 |
| n26 | N26 | none in simple-icons | Not verified (guidelines unreadable or silent): monochrome. Could not be read or says nothing on third-party use; treated as the safe option. | monochrome | 2026-12-11 |
| neon | Neon | https://neon.com/brand | Official colour if 3:1 on the panel, else plain monochrome. Integrations allowed; logo unedited and never recoloured; mono version on busy or low-contrast backgrounds. | colour | 2026-12-11 |
| netflix | Netflix | https://brand.netflix.com/en/assets/logos | Not verified (guidelines unreadable or silent): monochrome. Could not be read or says nothing on third-party use; treated as the safe option. | monochrome | 2026-12-11 |
| notion | Notion | none in simple-icons | Not verified (guidelines unreadable or silent): monochrome. Could not be read or says nothing on third-party use; treated as the safe option. | monochrome | 2026-12-11 |
| ollama | Ollama | none in simple-icons | Not verified (guidelines unreadable or silent): monochrome. Could not be read or says nothing on third-party use; treated as the safe option. | monochrome | 2026-12-11 |
| openrouter | OpenRouter | none in simple-icons | Not verified (guidelines unreadable or silent): monochrome. Could not be read or says nothing on third-party use; treated as the safe option. | monochrome | 2026-12-11 |
| paypal | PayPal | https://newsroom.paypal-corp.com/media-resources | Not verified (guidelines unreadable or silent): monochrome. Could not be read or says nothing on third-party use; treated as the safe option. | monochrome | 2026-12-11 |
| perplexity | Perplexity | none in simple-icons | Not verified (guidelines unreadable or silent): monochrome. Could not be read or says nothing on third-party use; treated as the safe option. | monochrome | 2026-12-11 |
| postgresql | PostgreSQL | https://www.postgresql.org/about/policies/trademarks/ | Official colour if 3:1 on the panel, else plain monochrome. Slonik allowed in its full-colour or black-and-white forms in factual references; unmodified, no implied endorsement. Attribution: «Postgres, PostgreSQL and the Slonik Logo are trademarks or registered trademarks of the PostgreSQL Community Association of Canada, and used with their permission.» | colour | 2026-12-11 |
| protonmail | Proton Mail | none in simple-icons | Not verified (guidelines unreadable or silent): monochrome. Could not be read or says nothing on third-party use; treated as the safe option. | monochrome | 2026-12-11 |
| revolut | Revolut | none in simple-icons | Not verified (guidelines unreadable or silent): monochrome. Could not be read or says nothing on third-party use; treated as the safe option. | monochrome | 2026-12-11 |
| searxng | SearXNG | none in simple-icons | Not verified (guidelines unreadable or silent): monochrome. Could not be read or says nothing on third-party use; treated as the safe option. | monochrome | 2026-12-11 |
| sentry | Sentry | none in simple-icons | Not verified (guidelines unreadable or silent): monochrome. Could not be read or says nothing on third-party use; treated as the safe option. | monochrome | 2026-12-11 |
| shopify | Shopify | https://www.shopify.com/brand-assets | Removed (generic drawn icon). Brand assets must be expressly authorized in writing. | - | 2026-12-11 |
| signal | Signal | https://signal.org/brand | Not verified (guidelines unreadable or silent): monochrome. Could not be read or says nothing on third-party use; treated as the safe option. | monochrome | 2026-12-11 |
| spotify | Spotify | https://developer.spotify.com/documentation/general/design-and-branding/#using-our-logo | Plain monochrome (white on dark, black on light). Green logo only on black or white backgrounds; on other backgrounds use the monochrome logo. Our tiles are neither. | monochrome | 2026-12-11 |
| square | Square | none in simple-icons | Not verified (guidelines unreadable or silent): monochrome. Could not be read or says nothing on third-party use; treated as the safe option. | monochrome | 2026-12-11 |
| stripe | Stripe | none in simple-icons | Not verified (guidelines unreadable or silent): monochrome. Could not be read or says nothing on third-party use; treated as the safe option. | monochrome | 2026-12-11 |
| supabase | Supabase | none in simple-icons | Not verified (guidelines unreadable or silent): monochrome. Could not be read or says nothing on third-party use; treated as the safe option. | monochrome | 2026-12-11 |
| telegram | Telegram | none in simple-icons | Not verified (guidelines unreadable or silent): monochrome. Could not be read or says nothing on third-party use; treated as the safe option. | monochrome | 2026-12-11 |
| todoist | Todoist | none in simple-icons | Not verified (guidelines unreadable or silent): monochrome. Could not be read or says nothing on third-party use; treated as the safe option. | monochrome | 2026-12-11 |
| trello | Trello | https://atlassian.design/foundations/logos | Not verified (guidelines unreadable or silent): monochrome. Could not be read or says nothing on third-party use; treated as the safe option. | monochrome | 2026-12-11 |
| whatsapp | WhatsApp | https://about.meta.com/brand/resources/whatsapp/whatsapp-brand | Removed (generic drawn icon). No explicit permission to identify a third-party service; colours must not be modified, monochrome not addressed. | - | 2026-12-11 |
| wise | Wise | https://wise.design/foundations/logo | Not verified (guidelines unreadable or silent): monochrome. Could not be read or says nothing on third-party use; treated as the safe option. | monochrome | 2026-12-11 |
| wordpress | WordPress | https://wordpressfoundation.org/trademark-policy | Removed (generic drawn icon). WordPress Foundation permission is required to use the logo; businesses may not put it in branding. | - | 2026-12-11 |
| x | X | https://about.x.com/en/who-we-are/brand-toolkit | Not verified (guidelines unreadable or silent): monochrome. Could not be read or says nothing on third-party use; treated as the safe option. | monochrome | 2026-12-11 |
| zapier | Zapier | https://www.figma.com/file/NQFxTCE5pGR3dHZt0DkOyy/Zapier-Brand-Guidelines-%5BExternal%5D?type=design&node-id=101-9701&mode=design | Not verified (guidelines unreadable or silent): monochrome. Could not be read or says nothing on third-party use; treated as the safe option. | monochrome | 2026-12-11 |
