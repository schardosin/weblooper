// App entry: the redesigned UI (Preact + design system).
// `?next` / `weblooper_ui` from the switch-over period are ignored; the old flag is cleaned up.
try { localStorage.removeItem('weblooper_ui') } catch {}
void import('./main-next')
