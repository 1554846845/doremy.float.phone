import {writeFileSync} from "node:fs";
import {uuidBootstrap} from "../lib/uuid.ts";
writeFileSync(new URL("../android-shell/app/src/main/assets/uuid-compat.js",import.meta.url), uuidBootstrap());
