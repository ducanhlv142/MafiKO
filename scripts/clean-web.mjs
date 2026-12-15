import {rm} from "node:fs/promises";
import {fileURLToPath} from "node:url";
// Clean generated assets only, never browser storage or source files.
await rm(fileURLToPath(new URL("../dist-web/",import.meta.url)),{recursive:true,force:true});
