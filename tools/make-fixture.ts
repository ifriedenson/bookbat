import { buildEpub } from "../tests/fixtures.ts";

/** Build tool: run with `npm run fixture`. Writes the sample EPUB used by the tests. */
export async function writeFixture(): Promise<string> {
  const { mkdirSync, writeFileSync } = await import("node:fs");
  const { dirname, resolve } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const here = dirname(fileURLToPath(import.meta.url));
  const output = resolve(here, "..", "tests", "fixtures", "bookbat-sample.epub");
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, buildEpub());
  return output;
}

if (process.argv[1]?.endsWith("make-fixture.ts")) {
  await writeFixture();
}
