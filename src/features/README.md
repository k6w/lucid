Each feature lives in its own folder and exports `mount(app: AppContext)` from `index.ts`.
A feature renders into `app.slots`, listens with `app.on`, and never touches another module's DOM.
