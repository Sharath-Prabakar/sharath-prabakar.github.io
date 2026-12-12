# Portfolio Frontend (sharath-prabakar.github.io)

React 19 + Vite 8 SPA with react-router 7. Deployed to GitHub Pages by
`.github/workflows/deploy.yml` on push to `main` (never push).

## Layout
- `src/App.jsx` — all routes. Add a page = add a `<Route>` here + a tile in `pages/MiniProjects`
  or `pages/Home` if it should be linked.
- `src/pages/<Feature>/` — one folder per page, `Feature.jsx` + `feature.css`.
  Biggest: `Scrum/Scrum.jsx` (Kanban board with `@dnd-kit`), `Admin/Admin.jsx`,
  `FPLManager/` (with `components/`), `EscapeTheDesert/`.
- `src/components/` — shared: `Modals/` (task/project modals), `NavBar/`, `HorizontalCalendar/`.
- `src/services/` — `chatService.js`, `fplService.js` API wrappers.
- `src/assets/` — logos and images.

## Conventions
- Backend URL comes from `import.meta.env.VITE_API_BASE_URL`; don't hardcode `localhost:8080` in
  new code. Known exceptions: `TvTracker.jsx` hardcodes it (local-only import tool) and
  `HabitStacker.jsx` falls back to it.
- Google sign-in via `@react-oauth/google` with `VITE_GOOGLE_CLIENT_ID`.
- Plain CSS per page (no Tailwind, no CSS modules). Charts use recharts, markdown uses
  react-markdown + rehype-raw.
- Scrum statuses must match the backend enum: TODO, IN_PROGRESS, REVIEW, DONE, BACKLOG.

## Commands
- Dev server: `npm run dev` (port 5173, the origin the backend allows)
- Done = `npm run build` and `npm run lint` both pass.
