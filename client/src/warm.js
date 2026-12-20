// Loads the next list a visitor is pointing at before they open it, so the
// page is already filled in when it appears. Each list is fetched at most
// once every few seconds however often it is hovered.
import { api } from "./api.js";
import { remember, rememberItems } from "./itemData.js";

const RECENT_MS = 15_000;
const recent = new Map(); // key -> time it was last warmed

function once(key, load) {
  const last = recent.get(key);
  if (last && Date.now() - last < RECENT_MS) return;
  recent.set(key, Date.now());
  load().catch(() => recent.delete(key));
}

export function warmSection(section) {
  import("./pages/ViewerSection.jsx").catch(() => {});
  remember(`sectionTitle:${section.id}`, section.title);
  once(`subsections:${section.id}`, () =>
    api.getSubsections(section.id).then((list) => remember(`subsections:${section.id}`, list || []))
  );
}

export function warmSubsection(subsection) {
  import("./pages/ViewerSubsection.jsx").catch(() => {});
  remember(`subTitle:${subsection.id}`, subsection.title);
  once(`items:${subsection.id}`, () =>
    api.getItems(subsection.id).then((list) => {
      remember(`items:${subsection.id}`, list || []);
      rememberItems(list);
    })
  );
}
