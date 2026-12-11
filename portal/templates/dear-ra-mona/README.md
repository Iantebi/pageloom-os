# DEAR•RA•MONA template (first real client template)

**The content of this template is client material and is NOT committed** (public repository; see the root `CLAUDE.md`
backup policy). Git-ignored here: `source/`, `dist/`, `node_modules/`, `.build/`. Committed: `build.mjs`, `package.json`,
`schema.json`, this file.

## Rebuild
1. Extract the private backup (read-only source: `pageloom-os-backups/base44-source-20261210/dear-ra-mona/dear-ra-mona.tgz`)
   into an empty folder, then copy into `source/`: `src/components/dear/`, `src/lib/dear-content.js`,
   `src/lib/site-content.js`, `src/index.css`, `tailwind.config.js` (keeping the same relative paths).
2. `node fetch-images.mjs` (downloads the 7 used pictures from the client's public Base44 file host, once, into git-ignored `assets/img` as WebP; they are not in the source backup).
3. `npm install` (build tooling only), then `node build.mjs` -> `dist/index.html`, `style.css`, `pageloom-connect.js`.
4. Local view: `portal/run-demo.ps1`, then `http://127.0.0.1:8788/dear/?site=<public id>`.

## What is editable from the panel (schema.json)
headline (first line of the h1), subtitle (hero paragraph), hero (hero background image), ctaText (text of the main hero button),
aboutText (first paragraph of the story section). Everything else, including every button target (WhatsApp, phone, e-mail,
Instagram, `#contact`), is fixed markup the connector never touches.

## Decisions (owner, 2026-12-11)
- Hero: the Hebrew `DearHero` stays; the English Drift video hero is not used.
- The gold second headline line stays fixed text (only the first line is editable).

## Differences from the live Base44 page (to review before connecting the real site)
- The source `/` route renders an English "Drift" hero above the Hebrew sections (left-over from another template); this copy uses `DearHero` (decided).
- The enquiry form keeps its original markup and texts; `form.js` posts it to the portal (`POST /public/<id>/enquiry`) instead of Base44. The thank-you panel is rendered from the original component. The original had no consent checkbox, only the line "details are kept only to answer the enquiry" next to the button, and form.js sends `consent: true` on that basis: confirm this wording with the client (privacy policy) before going live. FAQ/testimonial widgets are static markup.
- The site must be listed in the site's `allowedOrigins` (the onboarding tool sets it from `--site-url`).
- Images are now our own static WebP files (`dist/img`); the hero is still replaceable from the panel. Confirm the client owns the photos before the real site goes live.
