# Whiteboard

An infinite-canvas whiteboard. React 19, TypeScript, Vite and the Canvas API, with no other runtime dependencies.
Frontend only for now: boards autosave to IndexedDB, and tabs of the same browser stay in sync.

```bash
cd frontend
npm install
npm run dev      # develop
npm run build    # typecheck + production build
npm run lint
```

Press `?` in the app for every shortcut, or `Ctrl+K` for the command palette.

## Structure

```
frontend/src/
  core/       board data and logic: types, store, geometry, connectors, arranging. No React.
  canvas/     drawing and pointer input: renderer, controller, snapping, resize/rotate
  services/   the outside world: storage, sync, PNG/SVG/JSON export
  app/        what the user can do: commands, shortcuts, clipboard, templates
  ui/         React components and styles
```

Each layer may import from the ones above it in this list, never from the ones below. ESLint enforces it.

| To add…              | Go to                                                               |
| -------------------- | ------------------------------------------------------------------- |
| a command / shortcut | `app/commands.ts` (palette, help and key handling pick it up)        |
| a shape              | `core/types.ts`, `core/geometry.ts` (outline), `app/commands.ts`     |
| a template           | `app/templates.ts`                                                  |

## Adding the realtime backend

Every edit is already a list of `Op`s (`core/store.ts`): an element or page with its `before` and `after`.
To go over a websocket, implement `Transport` from `services/sync.ts` and pass it to `connect()` in `ui/App.tsx`:

```ts
type Transport = {
  send: (ops: Op[]) => void;
  subscribe: (onOps: (ops: Op[]) => void) => () => void;
};
```

Remote ops go through `store.applyRemote()`, so undo only ever touches your own changes. Conflicts are
last-write-wins per element. The backend still needs to supply the initial board to people joining, ordering, and cursors.
