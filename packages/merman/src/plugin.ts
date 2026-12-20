import { Plugin } from "@codeon/plugin/tui"
import { createMermaidCodeBlockRenderer } from "./markdown.js"
import { resolveCodeonDiagramPalette } from "./palette.js"

export default Plugin.define({
  id: "codeon.merman",
  setup(context) {
    context.markdown.registerCodeBlockRenderer(
      "mermaid",
      createMermaidCodeBlockRenderer(context.renderer, () => ({
        colors: resolveCodeonDiagramPalette(context.theme, context.themeMode),
      })),
    )
  },
})
