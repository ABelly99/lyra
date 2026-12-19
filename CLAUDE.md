# Lyra: notes for AI sessions

Core job: show a song's lyrics in time, staged beautifully, on a phone, without babysitting sync.

- Static site with vanilla ES modules, no build step, and GitHub Pages from `main` at the repo root.
- Before UI work, read DESIGN.md. Use only the tokens in `css/app.css` `:root`. `npm run check` runs the token audit.
- Pure logic (parse/timeline/match/mic decisions) is tested with `npm test`. Add a test there for any logic change.
- Bump `CACHE` in `sw.js` when shipping changes, or installed PWAs keep old files.
- iTunes search: never add `media=music`, because it redirects iOS Safari to a `musics://` link.
