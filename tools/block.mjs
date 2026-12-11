// Turns a training-block template into Program rows for the Sheet.
// Run: node tools/block.mjs path/to/template.json [rules.json] > rows.json
// Templates hold a client's plan, so keep them out of this public repo (blocks/ is ignored).
// The template and rules formats are described above blockRows() in web/logic.js.
import { readFileSync } from "node:fs";
import { blockRows } from "../web/logic.js";

const [tpl, rules] = process.argv.slice(2);
if (!tpl) {
  console.error("Usage: node tools/block.mjs template.json [rules.json]");
  process.exit(1);
}
const rows = blockRows(JSON.parse(readFileSync(tpl, "utf8")), rules ? JSON.parse(readFileSync(rules, "utf8")) : {});
process.stdout.write(JSON.stringify(rows, null, 2) + "\n");
