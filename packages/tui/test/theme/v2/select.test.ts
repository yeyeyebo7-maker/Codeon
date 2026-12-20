import { expect, test } from "bun:test"
import { selectTheme, selectThemeMode, supportsThemeMode, themeModes } from "@codeon/theme/tui"
import { getCodeonClassicTheme } from "../../../src/theme"

test("selects complete light and dark themes independently", () => {
  const light = selectTheme(getCodeonClassicTheme(), "light")
  const dark = selectTheme(getCodeonClassicTheme(), "dark")
  expect(selectTheme(getCodeonClassicTheme())).toEqual(light)
  expect(light.hue).toEqual(getCodeonClassicTheme().light.hue)
  expect(dark.text).toEqual(getCodeonClassicTheme().base.text)
  expect(dark.hue).toEqual(getCodeonClassicTheme().dark.hue)
  expect(selectThemeMode(getCodeonClassicTheme(), "dark")).toEqual({ theme: dark, mode: "dark" })
})

test("selects the available mode when the requested mode is missing", () => {
  const lightOnly = { base: getCodeonClassicTheme().base, light: getCodeonClassicTheme().light } as const
  const darkOnly = { base: getCodeonClassicTheme().base, dark: getCodeonClassicTheme().dark } as const

  expect(themeModes(lightOnly)).toEqual(["light"])
  expect(themeModes(darkOnly)).toEqual(["dark"])
  expect(supportsThemeMode(lightOnly, "light")).toBeTrue()
  expect(supportsThemeMode(lightOnly, "dark")).toBeFalse()
  expect(selectThemeMode(lightOnly, "dark")).toEqual({ theme: selectTheme(getCodeonClassicTheme(), "light"), mode: "light" })
  expect(selectThemeMode(darkOnly, "light")).toEqual({ theme: selectTheme(getCodeonClassicTheme(), "dark"), mode: "dark" })
})
