# Event themes

Each SITCON year has its own key visual. Themes are written in code here and given an id. In the admin event editor (**Options → Theme**) an event picks one theme. Events with no theme use the default look.

## How it works

- `types/src/theme.ts` holds `EVENT_THEME_IDS`, the list of theme ids. The backend checks each event's theme against it.
- `themes/registry.ts` gives each theme its name and swatch for the admin picker. It is typed as `Record<EventThemeId, …>`, so if an id is in the list but not registered, or registered but not in the list, the build fails.
- `app/[locale]/[event]/layout.tsx` renders `<EventTheme>`. This puts a hidden `data-event-theme="<id>"` marker on every page of that event.
- `themes/<id>/theme.css` scopes every rule under `:root:has([data-event-theme="<id>"])`. Nav, Footer and `<body>` sit outside the event layout, but the theme still reaches them because the scope is `:root`. Once the visitor leaves the event's pages, the marker is gone and the theme no longer applies.
- If an event names a theme that has since been removed from code, it falls back to the default look.

## Adding a theme

1. Add the id to `EVENT_THEME_IDS` in `types/src/theme.ts`, for example `"sitcon-2027"`. Then rebuild the types with `pnpm --filter types build`.
2. Register it in `themes/registry.ts` with a name, a description and a swatch.
3. Create `themes/sitcon-2027/theme.css` and add `@import "./sitcon-2027/theme.css";` to `themes/themes.css`.
4. Put images and fonts in `public/themes/sitcon-2027/` and refer to them as `/themes/sitcon-2027/...`.
5. Choose the theme on the event in the admin.

No database migration is needed: the column stores the id as text.

## Writing theme CSS

- **Tokens first.** Override the variables from `app/globals.css`: `--background`, `--primary`, `--accent`, `--border`, `--ring` and the rest. Every component built on the tokens picks up the change.
- **Always write a dark block.** `:root:has(...)` is more specific than `.dark`, so your light values would also apply in dark mode. Add a `:root.dark:has([data-event-theme="<id>"])` block after the light one. `themes/example/theme.css` shows the pattern.
- **Beyond tokens.** Much of the public UI uses Tailwind `gray-*` classes directly, including the ticket card, Markdown content and the nav. Overriding the tokens won't recolor those parts. Target them directly instead, still under the theme scope, for example `:root:has([data-event-theme="<id>"]) .ticket { … }`.

## What a theme covers

A theme only applies on routes under `app/[locale]/[event]/`: the event page, form, success, ticket and referral pages. The home page, `my-registration` and the admin are not themed.

## The `example` theme

`example` is a placeholder that shows the system working. Once the first real theme exists, rename or delete it in all three places: `types/src/theme.ts`, `themes/registry.ts` and `themes/themes.css`. If any event still uses `example` when you remove it, that event falls back to the default look.
