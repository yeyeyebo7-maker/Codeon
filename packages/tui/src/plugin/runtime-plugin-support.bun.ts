import { ensurePluginRuntime, provides } from "@codeon/plugin/runtime"
import { Plugin, PluginContextProvider, usePlugin } from "@codeon/plugin/tui"
import { ensureRuntimePluginSupport } from "@opentui/solid/runtime-plugin-support/configure"

ensurePluginRuntime()
ensureRuntimePluginSupport({
  additional: {
    "@codeon/plugin/tui": { Plugin, PluginContextProvider, usePlugin },
  },
  preserve: provides,
})
