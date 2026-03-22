/**
 * Register `@/*` → project root before ts-node loads any `lib/**` files.
 *
 * Do NOT use `-r tsconfig-paths/register` together with `ts-node --project <file>`:
 * tsconfig-paths treats `--project` as a cwd and skips registration (see tsconfig-paths register.js).
 */
const path = require("path");
const { register } = require("tsconfig-paths");

const projectRoot = path.resolve(__dirname, "..");

register({
  baseUrl: projectRoot,
  paths: {
    "@/*": ["./*"],
  },
});
