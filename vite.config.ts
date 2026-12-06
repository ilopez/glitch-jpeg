import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";

const SHOWCASE = resolve(__dirname, "public/showcase");

/**
 * Dev-only endpoints that write showcase entries into public/showcase/ so they get
 * committed and deployed with the static site. Not present in the production build.
 *   POST   /__showcase  { id, title, note, sourceName, recipe, created, final, source }  (images base64)
 *   PATCH  /__showcase?id=...  { title, note }
 *   DELETE /__showcase?id=...
 */
function showcaseWriter(): Plugin {
  const readIndex = async () => {
    try { return JSON.parse(await readFile(join(SHOWCASE, "index.json"), "utf8")); } catch { return { entries: [] }; }
  };
  const writeIndex = (idx: unknown) => writeFile(join(SHOWCASE, "index.json"), JSON.stringify(idx, null, 2) + "\n");
  return {
    name: "showcase-writer",
    apply: "serve",
    configureServer(server) {
      // Serve showcase files straight from disk. public/showcase is excluded from the watcher
      // (so saving doesn't reload the page), which also means Vite's own public-file list
      // never learns about new entries and would answer with index.html instead.
      server.middlewares.use("/showcase", async (req, res, next) => {
        const rel = decodeURIComponent((req.url ?? "/").split("?")[0]);
        if (rel.includes("..")) { res.statusCode = 400; res.end(); return; }
        try {
          const data = await readFile(join(SHOWCASE, rel));
          const type = rel.endsWith(".jpg") ? "image/jpeg" : rel.endsWith(".json") ? "application/json" : "application/octet-stream";
          res.setHeader("content-type", type);
          res.setHeader("cache-control", "no-store");
          res.end(data);
        } catch { next(); }
      });
      server.middlewares.use("/__showcase", async (req, res) => {
        try {
          const url = new URL(req.url ?? "", "http://x");
          if (req.method === "DELETE") {
            const id = url.searchParams.get("id") ?? "";
            if (!/^[a-z0-9-]+$/.test(id)) throw new Error("bad id");
            await rm(join(SHOWCASE, id), { recursive: true, force: true });
            const idx = await readIndex();
            idx.entries = idx.entries.filter((e: { id: string }) => e.id !== id);
            await writeIndex(idx);
            res.end("{}");
            return;
          }
          if (req.method === "PATCH") {
            const id = url.searchParams.get("id") ?? "";
            if (!/^[a-z0-9-]+$/.test(id)) throw new Error("bad id");
            let body = "";
            for await (const chunk of req) body += chunk;
            const { title, note } = JSON.parse(body);
            const file = join(SHOWCASE, id, "entry.json");
            const entry = { ...JSON.parse(await readFile(file, "utf8")), title, note: note || undefined };
            await writeFile(file, JSON.stringify(entry, null, 2) + "\n");
            const idx = await readIndex();
            idx.entries = idx.entries.map((e: { id: string }) => (e.id === id ? entry : e));
            await writeIndex(idx);
            res.end("{}");
            return;
          }
          if (req.method !== "POST") { res.statusCode = 405; res.end(); return; }
          let body = "";
          for await (const chunk of req) body += chunk;
          const e = JSON.parse(body);
          if (!/^[a-z0-9-]+$/.test(e.id)) throw new Error("bad id");
          const dir = join(SHOWCASE, e.id);
          await mkdir(dir, { recursive: true });
          await writeFile(join(dir, "final.jpg"), Buffer.from(e.final, "base64"));
          await writeFile(join(dir, "source.jpg"), Buffer.from(e.source, "base64"));
          const entry = { id: e.id, title: e.title, note: e.note, sourceName: e.sourceName, created: e.created, recipe: e.recipe };
          await writeFile(join(dir, "entry.json"), JSON.stringify(entry, null, 2) + "\n");
          const idx = await readIndex();
          idx.entries = [entry, ...idx.entries.filter((x: { id: string }) => x.id !== e.id)];
          await writeIndex(idx);
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify({ ok: true, path: `public/showcase/${e.id}/` }));
        } catch (err) {
          res.statusCode = 400;
          res.end(JSON.stringify({ error: String((err as Error).message ?? err) }));
        }
      });
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [showcaseWriter()],
  // The repo lives on /mnt/c; WSL doesn't deliver file-change events from the Windows drive, so poll.
  // public/showcase is written by the plugin above; don't reload the page when it changes.
  server: { watch: { usePolling: true, interval: 300, ignored: ["**/public/showcase/**"] } },
});
