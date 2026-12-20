// `debug paths db` with a relative `CODEON_DB`, which resolves against the data directory.
import { defineCli } from "../../cli/run"

export default defineCli({
  args: ["debug", "paths", "db"],
  env: { CODEON_DB: "../custom/./my.db" },
})
