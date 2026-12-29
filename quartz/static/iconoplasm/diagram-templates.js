// Studio pathway template catalog. Every template is backed solely by its
// Studio v5 JSON file under `./studio/templates/<id>.json` and its 960 px WebP
// library preview (`./studio/templates/<id>.webp`). Regenerate previews and
// refresh gene envelopes via `scripts/sync-studio-templates.mjs`.
export const DIAGRAM_TEMPLATES = Object.freeze([
  Object.freeze({
    id: "smad",
    name: "SMAD signaling",
    category: "Faction charts",
    page: { width: 1080, height: 1360 },
  }),
  Object.freeze({
    id: "notch",
    name: "Notch signaling",
    category: "Faction charts",
    page: { width: 1100, height: 1260 },
  }),
  Object.freeze({
    id: "wnt",
    name: "Wnt signaling",
    category: "Faction charts",
    page: { width: 1380, height: 1540 },
  }),
  Object.freeze({
    id: "mtor",
    name: "mTOR signaling",
    category: "Faction charts",
    page: { width: 1200, height: 1380 },
  }),
  Object.freeze({
    id: "hedgehog",
    name: "Hedgehog signaling",
    category: "Faction charts",
    page: { width: 1040, height: 1350 },
  }),
  Object.freeze({
    id: "dna-licensing",
    name: "DNA replication licensing",
    category: "Faction charts",
    page: { width: 1020, height: 1380 },
  }),
  Object.freeze({
    id: "g1s",
    name: "G1–S checkpoint",
    category: "Faction charts",
    page: { width: 1020, height: 1268 },
  }),
  Object.freeze({
    id: "g2m",
    name: "G2–M transition",
    category: "Faction charts",
    page: { width: 1060, height: 1160 },
  }),
  Object.freeze({
    id: "anaphase",
    name: "Anaphase & mitotic exit",
    category: "Faction charts",
    page: { width: 1200, height: 1220 },
  }),
  Object.freeze({
    id: "nuclear-envelope",
    name: "Nuclear envelope & progeria",
    category: "Faction charts",
    page: { width: 1040, height: 1080 },
  }),
  Object.freeze({
    id: "ureteric-bud",
    name: "Ureteric bud development",
    category: "Faction charts",
    page: { width: 1060, height: 1436 },
  }),
  Object.freeze({
    id: "faction",
    name: "Oncogene-induced apoptosis",
    category: "Faction charts",
    page: { width: 1120, height: 1180 },
  }),
  Object.freeze({
    id: "control-variable",
    name: "PI3K–AKT (PIP₃ : PIP₂)",
    category: "Control variable charts",
    page: { width: 1380, height: 1060 },
  }),
  Object.freeze({
    id: "mechanism",
    name: "EGFR–MAPK signaling",
    category: "Mechanism charts",
    page: { width: 1340, height: 1000 },
  }),
])

export function templateThumbnail(id) {
  return new URL(`./studio/templates/${id}.webp`, import.meta.url).href
}

export function templateDocumentUrl(id) {
  return new URL(`./studio/templates/${id}.json`, import.meta.url).href
}

export function diagramTemplate(id) {
  return DIAGRAM_TEMPLATES.find((template) => template.id === id) || null
}
