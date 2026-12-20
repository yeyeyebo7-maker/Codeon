# U01: a broken custom `codeon` theme falls back to the built-in one

**TypeScript.** A custom theme file named `codeon` replaces the built-in `codeon` theme
(`packages/tui/src/theme/index.ts:42-52`), and `codeon` is the theme every failed theme falls back to. When the
custom `codeon` is malformed, that fallback fails too: the `selected` memo rethrows for `codeon`
(`packages/tui/src/context/theme.tsx:298-308`), so the TUI stops. For example, `setCustomThemes({ codeon: { base:
{} } })` makes `parseTheme(allThemes().codeon)` throw `Invalid theme: codeon value is an invalid value`.

**Rust.** `ThemeState` (`crates/ui/src/theme/state.rs`) shows the failed theme's error toast as for any broken
theme, then loads the built-in `codeon` theme and logs `custom theme codeon: <message>; using the built-in
codeon theme`. This holds whether the broken custom `codeon` was selected or was the fallback of another theme
(a broken custom theme, or `system` without a terminal palette).

**Reason.** Defects the TypeScript client shares are fixed in Rust and recorded as deviations. A broken theme file should not stop the client.
