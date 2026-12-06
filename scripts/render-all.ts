// Node check: apply each technique (defaults, seed 1) to its fixture and write the JPEGs.
// Usage: npm run render-all -- <outdir>   (default ./render-all, gitignored)
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { defaults, run } from "../src/engine/apply";
import { TECHNIQUE_LIST } from "../src/techniques";

const out = process.argv[2] ?? "render-all";
mkdirSync(out, { recursive: true });
for (const t of TECHNIQUE_LIST) {
  const input = new Uint8Array(readFileSync(`public/fixtures/testcard-${t.base}.jpg`));
  try {
    const st = run(input, [{ technique: t.id, params: defaults(t.id), seed: 1 }]).at(-1)!;
    writeFileSync(`${out}/${t.id}.jpg`, st.bytes);
    console.log(`${t.id.padEnd(20)} ok   ${st.trail[0].changes.length} change(s)${st.parsed.error ? "  parse: " + st.parsed.error : ""}`);
  } catch (e) {
    console.log(`${t.id.padEnd(20)} FAIL ${(e as Error).message}`);
  }
}
