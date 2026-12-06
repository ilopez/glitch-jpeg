import type { Base } from "./engine/types";
import { mountCreate } from "./ui/create";
import { mountDiscover } from "./ui/discover";
import { el } from "./ui/dom";
import { mountGenerate } from "./ui/generate";
import { mountShowcase } from "./ui/showcase";
import { SourceStore } from "./ui/source";

const BASES: Base[] = ["baseline", "restart", "progressive"];
const ROUTES = ["discover", "generate", "create", "showcase"] as const;
type Route = (typeof ROUTES)[number];

async function load(): Promise<Record<Base, Uint8Array>> {
  const entries = await Promise.all(
    BASES.map(async (b) => {
      const r = await fetch(`fixtures/testcard-${b}.jpg`);
      if (!r.ok) throw new Error(`fixture ${b}: ${r.status}`);
      return [b, new Uint8Array(await r.arrayBuffer())] as const;
    }),
  );
  return Object.fromEntries(entries) as Record<Base, Uint8Array>;
}

async function main() {
  const app = document.getElementById("app")!;
  const fixtures = await load();
  const views = { discover: el("div", { class: "view" }), generate: el("div", { class: "view" }), create: el("div", { class: "view" }), showcase: el("div", { class: "view" }) };
  app.replaceChildren(...ROUTES.map((r) => views[r]));

  const store = new SourceStore(fixtures);
  const create = mountCreate(views.create, store);
  mountGenerate(views.generate, store, (recipe) => {
    location.hash = "#/create";
    create.load(recipe, { fromGenerate: true });
  });
  mountShowcase(views.showcase, store, (recipe) => {
    create.load(recipe);
    location.hash = "#/create";
  });
  mountDiscover(views.discover, fixtures, (base, layer) => {
    create.addFrom(base, layer);
    location.hash = "#/create";
  });

  const route = (): Route => {
    const r = location.hash.replace(/^#\/?/, "");
    return (ROUTES as readonly string[]).includes(r) ? (r as Route) : "discover";
  };
  // Each view keeps its own scroll position (they share the window's scrollbar).
  const scrollOf: Partial<Record<Route, number>> = {};
  let current: Route | null = null;
  const show = () => {
    const r = route();
    if (current && current !== r) scrollOf[current] = window.scrollY;
    current = r;
    for (const k of ROUTES) views[k].hidden = k !== r;
    window.scrollTo(0, scrollOf[r] ?? 0);
    document.querySelectorAll<HTMLAnchorElement>(".top nav a[data-route]").forEach((a) => a.classList.toggle("on", a.dataset.route === r));
    document.title = `glitch-jpeg · ${r}`;
  };
  history.scrollRestoration = "manual"; // we restore per view ourselves
  window.addEventListener("hashchange", show);
  void store.restore();
  show();
}

main().catch((e) => { document.getElementById("app")!.textContent = `Failed: ${e}`; });
