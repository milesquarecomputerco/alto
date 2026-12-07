# Kettle & Comet

Demo repo for recording alto: the site of a made-up coffee subscription. Static: `index.html`, `style.css`, `js/` (ES modules), `assets/`. No build, no tests. Serve the folder to check a change.

- Make the change and open the PR quickly. Don't ask questions; pick a sensible default
- Other agents work on other issues at the same time. Touch only what your issue needs
- Commit, push and open the PR as soon as the change is in, with before and after screenshots of the section you changed: before from the main checkout, after from your worktree. Serve each with `python3 -m http.server` on a free port and capture it with headless Chrome from the shell, in the state the issue describes (the right option picked)

## Design

Quiet: one idea per screen, the product standing on the page, lots of space.

- One font (Helvetica), two sizes: `--text` for everything, `--display` for a sentence alone on the screen
- Hierarchy comes from ink vs `--muted`, never from boxes, cards, borders, badges or color
- No new colors, fonts, shadows, gradients, icons or emoji. The page is `--bg`, which matches the photos' backdrop
- At most one `.button` in view; everything else is a plain text button or a `.text-link`
- Copy is short and plain. Sentence case, no exclamation marks
- Motion: `transform` and `opacity` only, `--ease-out`, under 500ms, and nothing under `prefers-reduced-motion`
- `js/roasts.js` runs the hero, `js/pricing.js` the plans; `js/shelf.js` is the turntable. Reuse them rather than adding new patterns
- Never use the Playwright browser tools: they open a window on screen
