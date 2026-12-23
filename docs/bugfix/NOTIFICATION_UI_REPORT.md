# Notification & UI Components Report

**Owner:** Agent 4 — Notifications & UI Components Engineer  
**Date:** 2026-12-23

## Files Created

| File | Purpose |
|------|---------|
| `public/js/ui.js` | Zero-dependency toast notification and accessible modal library exposed on `window.BakBakUI`. |
| `public/css/ui.css` | Compact, `bb-`-prefixed stylesheet matching BakBak.ai design tokens and `public/css/app.css` breakpoints. |
| `docs/bugfix/NOTIFICATION_UI_REPORT.md` | This report and integration reference. |

No existing files (`public/js/app.js`, `public/css/app.css`, HTML pages, or backend files) were modified.

## Design Token Alignment

Reuses CSS custom properties from `public/css/app.css` with safe fallbacks:
- `--accent: #721C2A` (error toast accent, primary modal action, invalid input border/message)
- `--ink: #111113` (info toast accent, focus rings, headings)
- `--muted: #6b6b6b` (close icon buttons)
- `--body: #4a4a4a` (modal body copy)
- `--line: #e6e6e6` (toast and modal borders)
- `--serif: 'Crimson Pro', Georgia, serif` (modal titles)
- `Inter, system-ui, sans-serif` (body and control typography)
- Responsive breakpoint: `@media (max-width: 767px)` (full-width top toast stack, stacked full-width modal buttons)

## Public API (`window.BakBakUI`)

### 1. Toast Notifications (`window.BakBakUI.notify`)
- `notify.success(message, options?)`
- `notify.error(message, options?)`
- `notify.warning(message, options?)`
- `notify.info(message, options?)`
- `notify.clear()`

Behavior:
- Top-right stacked Toastify-style notifications with smooth slide-in/slide-out transitions.
- Auto-dismisses after `4000ms` by default (`options.duration` overrides; `0` disables).
- Pauses countdown timer and progress bar on pointer hover or keyboard focus.
- Manual dismiss button (`aria-label="Dismiss notification"`), plus `{ id, dismiss }` handle returned from each call.
- Accessibility: `role="alert"` / `aria-live="assertive"` for errors, `role="status"` / `aria-live="polite"` for success, warning, and info; `aria-atomic="true"`.
- Caps concurrent visible toasts at 5 (oldest dismissed first).
- Safe DOM rendering via `textContent` and `createElementNS` SVG icons (no `innerHTML`).

### 2. Confirmation Modal (`window.BakBakUI.confirmModal`)
```js
const ok = await window.BakBakUI.confirmModal({
  title: 'Delete event?',
  message: 'This action cannot be undone.',
  confirmText: 'Delete',
  cancelText: 'Cancel',
  danger: true
});
```
- Returns `Promise<boolean>`.
- Accessible `role="dialog"`, `aria-modal="true"`, `aria-labelledby`, and `aria-describedby`.
- Closes on Escape, backdrop click, close button, or Cancel (`false`); resolves `true` on Confirm.
- Focus moves to Cancel when `danger: true` (safer default) or Confirm otherwise; Tab/Shift+Tab trapped inside the dialog; restores focus on close.
- Reference-counted `body.bb-modal-open` scroll lock.

### 3. Prompt Modal (`window.BakBakUI.promptModal`)
```js
const name = await window.BakBakUI.promptModal({
  title: 'Rename event',
  label: 'Event name',
  placeholder: 'e.g. Diwali Family Gathering',
  defaultValue: currentName,
  confirmText: 'Save',
  cancelText: 'Cancel'
});
```
- Returns `Promise<string | null>`.
- Uses `<form novalidate>` with inline error rendering (`role="alert"`, `aria-invalid`, `aria-describedby`) — no native browser validation popups.
- Enter submits, Escape / backdrop click / close / Cancel resolves `null`.
- Validates non-empty trimmed input by default (`required: true`), plus optional `validate(value)` callback returning an error string.
- Focuses input on open and selects `defaultValue` if provided.

## Accessibility & Resilience
- Full `prefers-reduced-motion: reduce` support.
- Idempotent promise settlement (cannot resolve twice).
- Zero external dependencies; ES5-compatible IIFE matching `public/js/app.js` conventions.

## Integration Note
To enable on any page, include before `js/app.js`:
```html
<link rel="stylesheet" href="css/ui.css">
<script src="js/ui.js"></script>
```

## Verification
- Syntax-checked `public/js/ui.js` with `node --check`.
- Confirmed `public/css/ui.css` uses only `bb-`-scoped classes and matching design tokens from `public/css/app.css`.
- Confirmed no unowned files were modified.
