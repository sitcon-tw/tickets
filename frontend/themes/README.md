# Event themes

Each SITCON year has its own key visual. Themes are written in code here and given an id. In the admin event editor (**Options → Theme**) an event picks one theme. Events with no theme use the default look.

| Theme         | Source                                                          |
| ------------- | --------------------------------------------------------------- |
| `sitcon-2027` | 2027 SITCON 主視覺 視覺識別系統規範 V1.0 and the final KV files |

## How it works

- `types/src/theme.ts` holds `EVENT_THEME_IDS`, the list of theme ids. The backend checks each event's theme against it.
- `themes/registry.ts` gives each theme its name and swatch for the admin picker, plus an optional `cover`. It is typed as `Record<EventThemeId, …>`, so if an id is in the list but not registered, or registered but not in the list, the build fails. The admin and the client-side event page both import it, so keep it free of `next/font` and other heavy imports.
- `app/[locale]/[event]/layout.tsx` renders `<EventTheme>`. This puts a hidden `data-event-theme="<id>"` marker on every page of that event.
- `themes/<id>/theme.css` scopes every rule under `:root:has([data-event-theme="<id>"])`. Nav, Footer and `<body>` sit outside the event layout, but the theme still reaches them because the scope is `:root`. Once the visitor leaves the event's pages, the marker is gone and the theme no longer applies.
- If an event names a theme that has since been removed from code, it falls back to the default look.

## Adding a theme

1. Add the id to `EVENT_THEME_IDS` in `types/src/theme.ts`, for example `"sitcon-2028"`. Then rebuild the types with `pnpm --filter types build`. A running dev backend only picks up the new id after it restarts.
2. Register it in `themes/registry.ts` with a name, a description, a swatch and, optionally, a `cover`.
3. Create `themes/sitcon-2028/theme.css` and add `@import "./sitcon-2028/theme.css";` to `themes/themes.css`.
4. Put images and fonts in `public/themes/sitcon-2028/` and refer to them as `/themes/sitcon-2028/...`.
5. If the theme uses fonts, see [Fonts](#fonts). For an animated background, see [Backdrop](#backdrop).
6. Choose the theme on the event in the admin.

No database migration is needed: the column stores the id as text.

## Cover image

When an event has no cover image (`ogImage`) of its own, the event page banner uses the theme's `cover` instead of `/assets/default.webp`. The banner is shown at about 3:1, so keep the important part of the art away from the top and bottom edges.

## Backdrop

A theme can add a full-page background component: a client component in `themes/<id>/Backdrop.tsx`, registered in `themes/ThemeBackdrop.tsx`. It is code-split and loaded only on that theme's pages, so other events never download it. Render it as a `position: fixed` layer with a negative `z-index` and `pointer-events: none`. Content panels are opaque, so the backdrop shows in the margins around them.

Ready-made animated backgrounds are available from [React Bits](https://reactbits.dev/backgrounds). Copy a component into `components/reactbits/` unmodified, with its attribution header; React Bits is MIT + Commons Clause, which allows use inside an application. Prefer components that respect `prefers-reduced-motion` and pause when off-screen, and use at most one WebGL canvas per page. A full-screen shader is heavy on phones: cap its resolution and frame rate (see `sitcon-2027/useGalaxyQuality.ts`).

## Writing theme CSS

- **Tokens first.** Override the variables from `app/globals.css`: `--background`, `--primary`, `--accent`, `--border`, `--ring` and the rest. Every component built on the tokens picks up the change.
- **Always write a dark block.** `:root:has(...)` is more specific than `.dark`, so your light values would also apply in dark mode. Add a `:root.dark:has([data-event-theme="<id>"])` block after the light one.
- **Re-tint Tailwind palettes.** Much of the public UI uses `gray-*` and `blue-*` classes directly, including cards, the nav, the ticket card and links. In Tailwind v4 those classes resolve to `var(--color-gray-100)` and so on, so a theme can redefine `--color-gray-*` and `--color-blue-*` under its scope to recolour them without touching components. Keep each step's OKLCH lightness and change only hue and chroma; components pair steps such as `bg-gray-100` with `text-gray-600` and rely on their contrast. `sitcon-2027/theme.css` shows how.
- **Check contrast.** Bright brand colours often fail as text on light backgrounds. Compute the ratios: 4.5:1 for text, 3:1 for large text and UI.
- **Beyond tokens.** Target specific elements directly when needed, still under the theme scope, for example `:root:has([data-event-theme="<id>"]) .ticket { … }`.

## Fonts

- **Google Fonts:** load them with `next/font/google` in `themes/<id>/fonts.ts`, always with `preload: false` so other events never fetch them. Export the family names as CSS custom properties and register them in `themes/fonts.ts`. `<EventTheme>` writes them onto `:root` under the theme scope, and `theme.css` uses them through `var(--…)`. This indirection is needed because `next/font` generates hashed family names. Note that `next build` downloads these fonts, so builds need network access.
- **Other fonts:** put the file in `public/themes/<id>/fonts/` with its licence, and use a plain `@font-face` in `theme.css`.

Either way, a font file only downloads when an element on the page actually uses that family.

## What a theme covers

A theme only applies on routes under `app/[locale]/[event]/`: the event page, form, success, ticket and referral pages. The home page, `my-registration` and the admin are not themed.

## sitcon-2027

- **Colours:** the guide's screen (RGB) palette. Dark-mode backgrounds and surfaces are sampled from the key visual's darks, a near-black violet (`#06030e`, `#100c25`, `#1f1c3d`). In light mode, where a screen colour is too pale to read on cream, the guide's print (CMYK) value is used instead, for example Orbit Blue `#0068B7`. The other neutral steps (re-tinted grays, card and border shades) are derived from the palette; they aren't specified in the guide.
- **Fonts:** Space Mono (English titles and numbers) and Noto Sans TC (body text) via `next/font/google`. 俐方體11號 / Cubic 11 (Chinese titles) is self-hosted from [ACh-K/Cubic-11](https://github.com/ACh-K/Cubic-11) v1.500 under its OFL licence.
- **Cover:** `kv.webp`, a 2400×1200 version of the final RGB key visual (`RGB.png`, without the logo).
- **Backdrop** (`Backdrop.tsx`), built from the key visual's own elements:
  - a starfield with four-point flares in the brand colours (React Bits [Galaxy](https://reactbits.dev/backgrounds/galaxy));
  - halftone-ring nebulae (CSS);
  - dashed orbits with hollow ring nodes, with coordinate labels hiding a "42" (`0x2A`, `DEC +42°`), as the guide suggests;
  - the halftone planets and moon from the guide (`elements/`).

  Light mode draws the same elements as an ink sketch on cream, after the guide's pencil-drawing version of the key visual. On phones, only the moon and one planet are kept.

- **Backdrop performance:** the starfield shader is the only costly part, and its cost grows with pixels × layers × frames. `useGalaxyQuality.ts` renders it below native resolution and at 30 fps (phones: 0.75× CSS pixels, 3 layers, 24 fps), then watches the page frame rate for a few seconds and steps down a tier whenever it falls under 50 fps, ending on a still frame on the weakest devices. It also pauses while the page scrolls and resumes where it left off, so the GPU is free for the scroll. Each orbit is its own `<svg>` rotated with CSS, so the rotation runs on the compositor instead of repainting the SVG every frame. The backdrop is sized to `100lvh` so that the phone address bar sliding in and out does not resize it, and the nebula glows sit on a fixed `body::before` layer rather than a `background-attachment: fixed` background, which is repainted on every scroll. With `prefers-reduced-motion`, everything holds still.
