import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildEpub } from "../tests/fixtures.ts";

const here = dirname(fileURLToPath(import.meta.url));
const output = resolve(here, "..", "tests", "fixtures", "bookbat-sample.epub");
mkdirSync(dirname(output), { recursive: true });
const bytes = buildEpub();
writeFileSync(output, bytes);
console.log(`wrote ${output} (${bytes.length} bytes)`);
