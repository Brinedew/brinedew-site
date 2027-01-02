import {
  COMPARTMENT_SHAPES,
  diagramReferences,
  effectiveLine,
  isDarkColour,
  lineEnds,
  pageBackgroundColour,
  relationshipKind,
} from "./diagram-document.js?v=6bebf5bfb03a67ae"
import {
  DEFAULT_FILLET_RADII,
  PATHWAY_TYPE_SCALE,
  buildCrossingHalos,
  enclosingFaction,
  factionBgRects,
  layoutStudioLabels,
  routeStudioDocument,
  toRoundedPath,
} from "./pathway-router.js?v=b7860a27d150d90a"
import { matchesFactionColour } from "./pathway-core.js?v=5f232be15c99edbf"

const X6_RUNTIME_URL = "./generated/x6-runtime.js?v=c9928004bc8e7440"
const LIBAVOID_JS_URL = new URL("./generated/libavoid.js", import.meta.url).href
const LIBAVOID_WASM_URL = new URL("./generated/libavoid.wasm", import.meta.url).href
const PATHWAY_CONNECTOR = "iconoplasm-pathway-smooth"
let libavoidPromise = null
function loadLibavoid() {
  libavoidPromise ||= import(LIBAVOID_JS_URL).then(async (mod) => {
    const lib = mod.AvoidLib || mod.default?.AvoidLib || mod.default
    if (!lib) throw new Error("libavoid module missing AvoidLib export")
    await lib.load(LIBAVOID_WASM_URL)
    return lib.getInstance()
  })
  return libavoidPromise
}
const GENE_SHAPE = "iconoplasm-gene"
const TEXT_SHAPE = "iconoplasm-text"
const MOLECULE_SHAPE = "iconoplasm-molecule"
const GAUGE_SHAPE = "iconoplasm-gauge"
const SQUARE_END_CONNECTOR = "iconoplasm-square-end"
const PAGE_SHAPE = "iconoplasm-page"
const PAGE_ID = "iconoplasm-page"
const PORT_IDS = ["top", "right", "bottom", "left"]
const INK = "#20120b"
// Default ink on a dark sheet (B-1050: the page takes any colour).
const LIGHT_INK = "#f1e9de"
const MIN_SCALE = 0.1
const MAX_SCALE = 4
const TEAL = "#1b7269"
const RUST = "#a24834"
const NOTE_FILL = "#f3e3b5"
const PAPER_FILL = "#fbf7f1"
const GRAIN_URL = new URL("./studio/paper-grain.jpg", import.meta.url).href
const FONT_URLS = {
  "IBM Plex Sans": [
    [400, new URL("./studio/IBMPlexSans-400.woff2", import.meta.url).href],
    [600, new URL("./studio/IBMPlexSans-600.woff2", import.meta.url).href],
  ],
}
const UI_FONT = '"IBM Plex Sans", "Segoe UI", sans-serif'
const SYMBOL_FONT = '"League Spartan", "Bahnschrift", sans-serif'

// Quartz's base stylesheet sets `fill` on every SVG <text> element, and any
// stylesheet beats an SVG fill attribute, so on the real site every label
// took the page's body colour. Text paint therefore goes in an inline style.
function textFill(colour) {
  return { fill: colour, style: { fill: colour } }
}

function inkFor(document) {
  return isDarkColour(pageBackgroundColour(document)) ? LIGHT_INK : INK
}

function tint(hex, alpha) {
  const value = /^#[0-9a-f]{6}$/i.test(hex || "") ? hex : TEAL
  const channel = (offset) => parseInt(value.slice(offset, offset + 2), 16)
  return `rgba(${channel(1)},${channel(3)},${channel(5)},${alpha})`
}

// B-1050: the snap step follows the zoom, so a dragged portrait lands on the
// lines the reader actually sees (10 units at 49% zoom is five screen pixels,
// which looked like no snapping at all).
function gridStepFor(scale) {
  if (scale >= 0.75) return 10
  if (scale >= 0.4) return 20
  return 40
}

// The side of a box a boundary point lies on, as the outward unit normal. An
// ellipse (a molecule) uses the normal of the ellipse at that point.
function endNormal(box, point, round) {
  if (round) {
    const cx = box.x + box.width / 2
    const cy = box.y + box.height / 2
    const rx = Math.max(1, box.width / 2)
    const ry = Math.max(1, box.height / 2)
    const nx = (point.x - cx) / (rx * rx)
    const ny = (point.y - cy) / (ry * ry)
    const length = Math.hypot(nx, ny) || 1
    return { x: nx / length, y: ny / length }
  }
  const sides = [
    [Math.abs(point.y - box.y), { x: 0, y: -1 }],
    [Math.abs(point.y - (box.y + box.height)), { x: 0, y: 1 }],
    [Math.abs(point.x - box.x), { x: -1, y: 0 }],
    [Math.abs(point.x - (box.x + box.width)), { x: 1, y: 0 }],
  ]
  sides.sort((left, right) => left[0] - right[0])
  return sides[0][1]
}

// B-1050: a line drawn "square" bends its last stretch so it meets the target
// perpendicular to the side it hits. KEGG's T-bar then lies flat against the
// portrait instead of tilting with the stem (the owner's "parallel to portrait
// edge, curving at the end"). Waypoints are kept; only the arrival bends.
function squareEndConnector(sourcePoint, targetPoint, routePoints = []) {
  const cell = this?.targetView?.cell
  const box = cell?.getBBox?.()
  let d = `M ${sourcePoint.x} ${sourcePoint.y}`
  for (const point of routePoints) d += ` L ${point.x} ${point.y}`
  const previous = routePoints.length ? routePoints[routePoints.length - 1] : sourcePoint
  const distance = Math.hypot(targetPoint.x - previous.x, targetPoint.y - previous.y)
  if (!box || distance < 2) return `${d} L ${targetPoint.x} ${targetPoint.y}`
  const normal = endNormal(box, targetPoint, cell.getData?.()?.itemType === "molecule")
  const reach = Math.min(40, distance / 2)
  const control = { x: targetPoint.x + normal.x * reach, y: targetPoint.y + normal.y * reach }
  return `${d} Q ${control.x} ${control.y} ${targetPoint.x} ${targetPoint.y}`
}

let runtimePromise = null
let shapesRegistered = false
let edgeCounter = 0
let instanceCounter = 0

function loadRuntime() {
  runtimePromise ||= import(X6_RUNTIME_URL).catch((error) => {
    // A release removed the runtime after this page opened: reload once
    // (Head.tsx), or let the next call try again.
    runtimePromise = null
    globalThis.__iconoplasmReloadForRelease?.(error)
    throw error
  })
  return runtimePromise
}

function edgeId() {
  edgeCounter += 1
  return `edge-${Date.now().toString(36)}-${edgeCounter}`
}

function compartmentShape(id) {
  return `iconoplasm-compartment-${id}`
}

// Each compartment is its own registered shape because the SVG elements
// differ (a band, an ellipse, stacked membranes). Paths use refD, which X6
// scales to the node box, so resizing never distorts the line weight.
const COMPARTMENT_MARKUP = {
  membrane: {
    markup: ["body", "top", "bottom", "label"],
    attrs: {
      body: { refWidth: "100%", refHeight: "100%", fill: "#ece3d3", stroke: "none" },
      top: { refWidth: "100%", height: 3, fill: "#c9b99d", stroke: "none" },
      bottom: { refWidth: "100%", height: 3, refY: "100%", y: -3, fill: "#c9b99d", stroke: "none" },
      // Receptors sit on the left of a membrane band, so its name goes right.
      label: {
        textAnchor: "end",
        refX: "100%",
        refX2: -14,
        refY: "50%",
        textVerticalAnchor: "middle",
        fill: "#7a5a3e",
      },
    },
  },
  cytoplasm: {
    markup: ["body", "label"],
    attrs: {
      body: {
        refWidth: "100%",
        refHeight: "100%",
        rx: 22,
        ry: 22,
        fill: "rgba(32,18,11,0.025)",
        stroke: "rgba(32,18,11,0.45)",
        strokeWidth: 1.5,
      },
      label: {
        textAnchor: "start",
        refX: 18,
        refY: 14,
        textVerticalAnchor: "top",
        fill: "#7a5a3e",
      },
    },
  },
  nucleus: {
    markup: [["ellipse", "body"], "label"],
    attrs: {
      body: {
        refCx: "50%",
        refCy: "50%",
        refRx: "50%",
        refRy: "50%",
        fill: "rgba(27,114,105,0.07)",
        stroke: "rgba(27,114,105,0.55)",
        strokeWidth: 1.5,
      },
      // Relationships usually enter a nucleus from above, so its name sits at
      // the lower edge, clear of incoming lines and their KEGG tags.
      label: {
        refX: "50%",
        refY: "100%",
        refY2: -14,
        textAnchor: "middle",
        textVerticalAnchor: "bottom",
        fill: TEAL,
      },
    },
  },
  mitochondrion: {
    markup: [["ellipse", "body"], ["path", "detail"], "label"],
    attrs: {
      body: {
        refCx: "50%",
        refCy: "50%",
        refRx: "50%",
        refRy: "50%",
        fill: "#fbebe2",
        stroke: "#cf9b7f",
        strokeWidth: 1.5,
      },
      detail: {
        refD: "M 10 50 C 18 20 24 80 32 50 S 46 20 54 50 S 68 80 76 50 S 86 22 92 50",
        fill: "none",
        stroke: "#cf9b7f",
        strokeWidth: 1.4,
        vectorEffect: "non-scaling-stroke",
      },
      label: {
        refX: "50%",
        refY: "100%",
        refY2: 8,
        textAnchor: "middle",
        textVerticalAnchor: "top",
        fill: "#9a6248",
      },
    },
  },
  er: {
    markup: [["path", "body"], "label"],
    attrs: {
      body: {
        refD: "M 0 12 C 25 2 75 22 100 12 M 0 37 C 25 27 75 47 100 37 M 0 62 C 25 52 75 72 100 62 M 0 87 C 25 77 75 97 100 87",
        fill: "none",
        stroke: "#9fb096",
        strokeWidth: 2.5,
        vectorEffect: "non-scaling-stroke",
      },
      label: {
        refX: "50%",
        refY: "100%",
        refY2: 8,
        textAnchor: "middle",
        textVerticalAnchor: "top",
        fill: "#5f7356",
      },
    },
  },
  faction: {
    markup: ["body", "label"],
    attrs: {
      body: {
        refWidth: "100%",
        refHeight: "100%",
        rx: 12,
        ry: 12,
        fill: tint(TEAL, 0.08),
        stroke: "none",
      },
      label: {
        textAnchor: "start",
        refX: 16,
        refY: 14,
        textVerticalAnchor: "top",
        fontSize: 13,
        fill: TEAL,
      },
    },
  },
  complex: {
    markup: ["body", "label"],
    attrs: {
      body: {
        refWidth: "100%",
        refHeight: "100%",
        rx: 4,
        ry: 4,
        fill: "none",
        stroke: "rgba(32,18,11,0.55)",
        strokeWidth: 1.2,
        strokeDasharray: "5 3",
      },
      label: {
        textAnchor: "start",
        refX: 10,
        refY: 8,
        textVerticalAnchor: "top",
        fill: "#5a4636",
      },
    },
  },
}

function markupItem(item) {
  const [tagName, selector] = Array.isArray(item)
    ? item
    : [item === "label" ? "text" : "rect", item]
  return { tagName, selector }
}

function portGroups() {
  return Object.fromEntries(
    PORT_IDS.map((position) => [
      position,
      {
        position,
        attrs: {
          circle: {
            class: "icono-x6-port-body",
            r: 5,
            magnet: true,
            stroke: "#fbf7f1",
            strokeWidth: 2,
            fill: TEAL,
          },
        },
      },
    ]),
  )
}

function registerShapes(Graph) {
  if (shapesRegistered) return
  Graph.registerNode(
    PAGE_SHAPE,
    {
      inherit: "rect",
      markup: [
        { tagName: "rect", selector: "sheet" },
        { tagName: "rect", selector: "grain" },
        { tagName: "rect", selector: "grid" },
      ],
      attrs: {
        sheet: { refWidth: "100%", refHeight: "100%", fill: PAPER_FILL, stroke: "none" },
        grain: { refWidth: "100%", refHeight: "100%", opacity: 0.45, stroke: "none" },
        grid: { refWidth: "100%", refHeight: "100%", stroke: "none" },
      },
    },
    true,
  )
  Graph.registerNode(
    GENE_SHAPE,
    {
      inherit: "rect",
      width: 132,
      height: 176,
      markup: [
        { tagName: "rect", selector: "body" },
        { tagName: "text", selector: "fallback" },
        { tagName: "image", selector: "portrait" },
        { tagName: "rect", selector: "frame" },
        { tagName: "rect", selector: "hgncBg" },
        { tagName: "text", selector: "hgncText" },
        { tagName: "text", selector: "caption" },
      ],
      attrs: {
        body: {
          refWidth: "100%",
          refHeight: "100%",
          rx: 3,
          ry: 3,
          fill: "transparent",
          stroke: "none",
        },
        fallback: {
          refX: "50%",
          refY: "50%",
          textAnchor: "middle",
          textVerticalAnchor: "middle",
          fontFamily: SYMBOL_FONT,
          fontWeight: 800,
          fontSize: 18,
          ...textFill("#475569"),
        },
        portrait: {
          refWidth: "100%",
          refHeight: "100%",
          preserveAspectRatio: "xMidYMid meet",
        },
        frame: {
          refWidth: "100%",
          refHeight: "100%",
          rx: 3,
          ry: 3,
          fill: "none",
          stroke: "none",
          strokeWidth: 1,
        },
        hgncBg: {
          refWidth: "100%",
          refHeight: "100%",
          rx: 4,
          ry: 4,
          fill: "#ffffff",
          stroke: "none",
          visibility: "hidden",
        },
        hgncText: {
          refX: "50%",
          refY: "50%",
          textAnchor: "middle",
          textVerticalAnchor: "middle",
          fontFamily: UI_FONT,
          fontWeight: 800,
          fontSize: 15,
          visibility: "hidden",
          ...textFill("#0f172a"),
        },
        caption: {
          refX: "50%",
          refY: "100%",
          refY2: 14,
          textAnchor: "middle",
          textVerticalAnchor: "middle",
          fontFamily: UI_FONT,
          fontWeight: 800,
          fontSize: 13,
          letterSpacing: "0.02em",
          ...textFill("#0f172a"),
        },
      },
      ports: { groups: portGroups(), items: PORT_IDS.map((group) => ({ id: group, group })) },
    },
    true,
  )
  Graph.registerNode(
    TEXT_SHAPE,
    {
      inherit: "rect",
      width: 260,
      height: 88,
      attrs: {
        body: { fill: "transparent", stroke: "transparent", rx: 2, ry: 2 },
        label: {
          fontFamily: UI_FONT,
          fontSize: 18,
          ...textFill(INK),
          textWrap: { width: -16, height: -12, ellipsis: true },
          textAnchor: "start",
          refX: 8,
          refY: 6,
          textVerticalAnchor: "top",
        },
      },
    },
    true,
  )
  Graph.registerNode(
    MOLECULE_SHAPE,
    {
      inherit: "rect",
      width: 150,
      height: 72,
      markup: [
        { tagName: "rect", selector: "body" },
        { tagName: "text", selector: "label" },
      ],
      attrs: {
        body: {
          refWidth: "100%",
          refHeight: "100%",
          rx: 36,
          ry: 36,
          fill: "#fbf7f1",
          stroke: INK,
          strokeWidth: 1.5,
        },
        label: {
          refX: "50%",
          refY: "50%",
          textAnchor: "middle",
          textVerticalAnchor: "middle",
          fontFamily: UI_FONT,
          fontWeight: 600,
          fontSize: 16,
          textWrap: { width: -16, height: -6, ellipsis: true },
          ...textFill(INK),
        },
      },
      ports: { groups: portGroups(), items: PORT_IDS.map((group) => ({ id: group, group })) },
    },
    true,
  )
  Graph.registerNode(
    GAUGE_SHAPE,
    {
      inherit: "rect",
      width: 300,
      height: 190,
      markup: [
        { tagName: "rect", selector: "body" },
        { tagName: "path", selector: "ticks" },
        { tagName: "path", selector: "needle" },
        { tagName: "circle", selector: "hub" },
        { tagName: "text", selector: "low" },
        { tagName: "text", selector: "high" },
        { tagName: "text", selector: "label" },
      ],
      attrs: {
        // A transparent fill still takes the pointer, so the whole box selects.
        body: {
          refWidth: "100%",
          refHeight: "100%",
          rx: 10,
          ry: 10,
          fill: "transparent",
          stroke: INK,
          strokeOpacity: 0.55,
          strokeWidth: 1,
        },
        ticks: { stroke: "none" },
        needle: { strokeWidth: 1, strokeLinejoin: "round" },
        hub: { fill: "none", strokeWidth: 2 },
        low: {
          textAnchor: "middle",
          fontFamily: UI_FONT,
          fontWeight: 600,
          letterSpacing: "0.12em",
        },
        high: {
          textAnchor: "middle",
          fontFamily: UI_FONT,
          fontWeight: 600,
          letterSpacing: "0.12em",
        },
        label: {
          textAnchor: "middle",
          textVerticalAnchor: "bottom",
          fontFamily: UI_FONT,
          fontWeight: 600,
        },
      },
      ports: { groups: portGroups(), items: PORT_IDS.map((group) => ({ id: group, group })) },
    },
    true,
  )
  Graph.registerConnector(SQUARE_END_CONNECTOR, squareEndConnector, true)
  Graph.registerConnector(
    PATHWAY_CONNECTOR,
    function pathwaySmoothConnector(sourcePoint, targetPoint, routePoints = [], args = {}) {
      const pts = [
        [sourcePoint.x, sourcePoint.y],
        ...routePoints.map((p) => [p.x, p.y]),
        [targetPoint.x, targetPoint.y],
      ]
      return toRoundedPath(
        pts,
        args?.radius90 ?? DEFAULT_FILLET_RADII.radius90,
        args?.radiusObtuse ?? DEFAULT_FILLET_RADII.radiusObtuse,
      )
    },
    true,
  )
  for (const shape of COMPARTMENT_SHAPES) {
    const spec = COMPARTMENT_MARKUP[shape.id]
    Graph.registerNode(
      compartmentShape(shape.id),
      {
        inherit: "rect",
        width: shape.width,
        height: shape.height,
        markup: spec.markup.map(markupItem),
        attrs: {
          ...spec.attrs,
          label: {
            fontFamily: UI_FONT,
            fontSize: 13,
            fontWeight: 600,
            letterSpacing: 1.3,
            ...spec.attrs.label,
            ...textFill(spec.attrs.label.fill),
          },
        },
      },
      true,
    )
  }
  shapesRegistered = true
}

function edgeColour(edge, ink = INK) {
  return edge.color || (relationshipKind(edge.kind).head === "bar" ? RUST : ink)
}

// Empty follows the kind: a T-bar meets the portrait square, an arrow keeps
// its angle.
function squareEnd(edge) {
  if (edge.end === "square") return true
  if (edge.end === "free") return false
  return relationshipKind(edge.kind).head === "bar"
}

function dashFor(edge) {
  const pattern = edge.pattern || (relationshipKind(edge.kind).dashed ? "dashed" : "solid")
  const width = edge.width || 1.5
  if (pattern === "dashed") return `${Math.max(4, width * 4)} ${Math.max(3, width * 2.5)}`
  if (pattern === "dotted") return `0.1 ${Math.max(3, width * 2.4)}`
  return ""
}

function markerFor(edge, ink) {
  const kind = relationshipKind(edge.kind)
  const colour = edgeColour(edge, ink)
  const size = edge.head_size || 8
  if (kind.head === "bar") {
    return {
      tagName: "path",
      d: `M 0 ${-size} L 0 ${size}`,
      fill: "none",
      stroke: colour,
      strokeWidth: Math.max(2, (edge.width || 1.5) * 1.4),
      strokeOpacity: edge.opacity,
    }
  }
  if (kind.head === "arrow") {
    return {
      name: "block",
      width: size * 1.25,
      height: size,
      fill: colour,
      stroke: colour,
      strokeWidth: 1,
      fillOpacity: edge.opacity,
      strokeOpacity: edge.opacity,
    }
  }
  return null
}

// Edits write these with `overwrite: true` so stale keys (a dash, a marker)
// go away, which also replaces X6's own `lines` group. Without its
// `connection` flag X6 stops writing the path, and the line freezes where it
// is while its portraits move on.
function edgeAttrs(edge, selected = false, ink = INK) {
  const width = edge.width || 1.5
  return {
    lines: { connection: true, strokeLinejoin: "round" },
    wrap: {
      stroke: selected ? "rgba(27,114,105,0.24)" : "transparent",
      strokeWidth: Math.max(10, width + 9),
      strokeLinecap: "round",
    },
    line: {
      "data-edge-line": "true",
      stroke: edgeColour(edge, ink),
      strokeWidth: width,
      strokeOpacity: edge.opacity ?? 1,
      strokeLinecap: dashFor(edge).startsWith("0.1") ? "round" : "butt",
      strokeLinejoin: "round",
      strokeDasharray: dashFor(edge),
      targetMarker: markerFor(edge, ink),
    },
  }
}

function labelOffset(edge, hasTag) {
  const lift = edge.label_size * 0.7 + 7 + (hasTag ? 14 : 0)
  if (edge.label_position === "on") return 0
  return edge.label_position === "below" ? lift : -lift
}

function textLabel(text, attrs, position) {
  return {
    markup: [{ tagName: "text", selector: "label" }],
    attrs: {
      label: {
        text,
        textAnchor: "middle",
        textVerticalAnchor: "middle",
        fontFamily: UI_FONT,
        paintOrder: "stroke",
        strokeLinejoin: "round",
        pointerEvents: "none",
        ...attrs,
        ...textFill(attrs.fill),
      },
    },
    position,
  }
}

function glyphLabel(d, colour, distance, width) {
  return {
    markup: [{ tagName: "path", selector: "glyph" }],
    attrs: {
      glyph: {
        d,
        fill: "none",
        stroke: colour,
        strokeWidth: Math.max(1.5, width),
        pointerEvents: "none",
      },
    },
    position: { distance, options: { keepGradient: true } },
  }
}

// KEGG prints modification tags (+p, -u, e) above the middle of the line,
// a tick across a dissociation and a slash across a missing interaction.
function edgeLabels(edge, background, ink = INK) {
  const kind = relationshipKind(edge.kind)
  const colour = edgeColour(edge, ink)
  const labels = []
  if (kind.tag) {
    labels.push(
      textLabel(
        kind.tag,
        {
          fill: colour,
          fontSize: 12,
          fontWeight: 600,
          stroke: background,
          strokeWidth: 4,
          fillOpacity: edge.opacity,
        },
        { distance: 0.5, offset: -10 },
      ),
    )
  }
  if (kind.tick) labels.push(glyphLabel("M 0 -7 L 0 7", colour, 0.5, edge.width))
  if (kind.slash) labels.push(glyphLabel("M -5 8 L 5 -8", colour, 0.62, edge.width))
  if (edge.label) {
    labels.push(
      textLabel(
        edge.label,
        {
          fill: edge.color || ink,
          fontSize: edge.label_size,
          fontWeight: 500,
          stroke: edge.label_background ? background : "none",
          strokeWidth: edge.label_background ? 6 : 0,
          fillOpacity: edge.opacity,
        },
        {
          distance: 0.5,
          offset: { x: 0, y: labelOffset(edge, Boolean(kind.tag)) },
          options: { absoluteOffset: true },
        },
      ),
    )
  }
  return labels
}

// B-1051: a relationship draws with its own routing, sides and end, or the
// page's lines where it has none.
function drawnLine(edge, lines) {
  return { ...edge, ...effectiveLine(edge, lines) }
}

function routerFor(edge) {
  return edge.routing === "orthogonal"
    ? { name: "orth", args: { padding: 14 } }
    : { name: "normal" }
}

// A curve leaving a top or bottom side starts vertically, one leaving a left
// or right side horizontally; X6's smooth connector otherwise picks by the
// larger of the two distances.
function connectorFor(edge, ends = null) {
  if (edge.routing === "curved") {
    const side = ends?.source?.side || ends?.target?.side
    if (side) return { name: "smooth", args: { direction: /top|bottom/.test(side) ? "V" : "H" } }
    return { name: "smooth" }
  }
  if (edge.jumps && edge.jumps !== "none")
    return { name: "jumpover", args: { type: edge.jumps, size: 5 } }
  if (edge.routing === "orthogonal") return { name: "rounded", args: { radius: 8 } }
  return squareEnd(edge) ? { name: SQUARE_END_CONNECTOR } : { name: "normal" }
}

function moleculeAttrs(node, ink = INK) {
  const colour = node.color || ink
  const r = Math.max(8, Math.round(Math.min(node.width || 150, node.height || 72) / 2))
  return {
    body: {
      rx: r,
      ry: r,
      stroke: node.fill ? "none" : colour,
      fill:
        node.fill ||
        (node.color ? tint(node.color, 0.12) : ink === INK ? "#fbf7f1" : "rgba(241,233,222,0.08)"),
    },
    label: {
      text: node.label,
      fontSize: node.font_size || 16,
      fontWeight: node.fill ? 700 : 600,
      ...textFill(colour),
    },
  }
}

// B-1051: the gauge is the tick-ring dial of current dashboard gauges (the
// owner picked it from Pinterest and Dribbble references, 2026-10-08): a
// 240-degree ring of 41 ticks, open at the bottom, that grow longer and
// heavier from LOW to HIGH, a slim needle on a ring hub, the ends' words under
// the ring and the name at the bottom of a hairline box. The box is
// transparent, so the page shows through. Everything is computed from the box
// size, so a resize redraws the ring round instead of stretching it.
const GAUGE_TICKS = 41
const GAUGE_NEEDLE_AT = { low: 1 / 6, middle: 0.5, high: 5 / 6 }

function gaugeAttrs(node, ink = INK) {
  const colour = node.color || ink
  const width = node.width
  const height = node.height
  const fontSize = node.font_size || 18
  const pad = 12
  const nameBand = fontSize * 1.2 + 12
  const radius = Math.max(
    16,
    Math.min((width - 2 * pad - 40) / Math.sqrt(3), (height - pad - nameBand - 22) / 1.5),
  )
  const scale = radius / 78
  const cx = width / 2
  const cy = pad + radius
  const round = (value) => Math.round(value * 100) / 100
  const point = (x, y) => `${round(x)} ${round(y)}`
  const direction = (t) => {
    const angle = ((210 - 240 * t) * Math.PI) / 180
    return { x: Math.cos(angle), y: -Math.sin(angle) }
  }
  let ticks = ""
  for (let index = 0; index < GAUGE_TICKS; index += 1) {
    const t = index / (GAUGE_TICKS - 1)
    const u = direction(t)
    const half = ((1.1 + 1.9 * t) * scale) / 2
    const outer = radius
    const inner = radius - (5 + 17 * t) * scale
    // A capsule: the tick's two long sides joined by round ends.
    const n = { x: -u.y * half, y: u.x * half }
    const at = (r, sign) => point(cx + u.x * r + sign * n.x, cy + u.y * r + sign * n.y)
    ticks +=
      `M ${at(outer, 1)} L ${at(inner, 1)} A ${round(half)} ${round(half)} 0 0 0 ${at(inner, -1)}` +
      ` L ${at(outer, -1)} A ${round(half)} ${round(half)} 0 0 0 ${at(outer, 1)} Z `
  }
  const u = direction(GAUGE_NEEDLE_AT[node.needle] ?? 0.5)
  const base = 3 * scale
  const tip = radius - 30 * scale
  const needle =
    `M ${point(cx - u.y * base, cy + u.x * base)} L ${point(cx + u.x * tip, cy + u.y * tip)}` +
    ` L ${point(cx + u.y * base, cy - u.x * base)} Z`
  const endY = cy + radius / 2 + 16 * scale
  const endSize = round(Math.max(9, 10.5 * Math.min(scale, 1.4)))
  // Text takes X6's refX/refY (whole units from the box's corner); X6 moves
  // text elements itself, so plain x and y attributes are overwritten.
  const endText = (x, text) => ({
    text,
    refX: round(x),
    refY: round(endY),
    fontSize: endSize,
    fillOpacity: 0.6,
    ...textFill(colour),
  })
  return {
    body: { stroke: colour },
    ticks: { d: ticks.trim(), fill: colour },
    needle: { d: needle, fill: colour, stroke: colour },
    hub: { cx: round(cx), cy: round(cy), r: round(6 * scale), stroke: colour },
    low: endText(cx - (radius * Math.sqrt(3)) / 2, node.low_label),
    high: endText(cx + (radius * Math.sqrt(3)) / 2, node.high_label),
    label: { text: node.label, fontSize, refX: round(cx), refY: height - 12, ...textFill(colour) },
  }
}

function textAttrs(node, ink = INK) {
  const fill = node.fill === "note" ? NOTE_FILL : node.fill === "paper" ? PAPER_FILL : "transparent"
  return {
    body: {
      fill,
      stroke: node.fill === "none" ? "transparent" : "rgba(32,18,11,0.18)",
      filter: node.fill === "note" ? "drop-shadow(0 2px 3px rgba(53,38,27,0.18))" : "none",
    },
    label: {
      text: node.text,
      fontSize: node.font_size,
      fontWeight: node.bold ? 600 : 400,
      fontStyle: node.italic ? "italic" : "normal",
      ...textFill(node.color || ink),
      textAnchor: node.align === "center" ? "middle" : node.align === "right" ? "end" : "start",
      refX: node.align === "center" ? "50%" : node.align === "right" ? "100%" : 8,
      refX2: node.align === "right" ? -8 : 0,
    },
  }
}

function geneAttrs(node, style = "portrait", ink = INK, toneColor = "") {
  const portraitUrl = node.asset?.portrait_url || ""
  const blotUrl =
    node.asset?.cdn_url || node.asset?.immutable_url || node.asset?.canonical_url || ""
  const isBlot = style === "blot"
  const isHgnc = style === "hgnc"
  const imgUrl = isBlot ? blotUrl || portraitUrl : portraitUrl || blotUrl
  const maxByWidth =
    (node.width * 0.9) / Math.max(1, String(node.label || node.symbol || "").length * 0.66)
  const fontSize = Math.max(
    14,
    Math.min(
      PATHWAY_TYPE_SCALE.hgncMax,
      Math.round(Math.min(node.width * PATHWAY_TYPE_SCALE.hgncRatio, maxByWidth)),
    ),
  )
  const captionSize = PATHWAY_TYPE_SCALE.geneLabel
  return {
    body: { fill: isBlot ? "#2a1d15" : "transparent", stroke: "none" },
    fallback: {
      text: node.symbol,
      fontSize: Math.max(12, Math.round(node.width / 6.5)),
      visibility: isHgnc || imgUrl ? "hidden" : "visible",
    },
    portrait: {
      xlinkHref: imgUrl,
      href: imgUrl,
      preserveAspectRatio: isBlot ? "xMidYMid slice" : "xMidYMid meet",
      visibility: isHgnc ? "hidden" : "visible",
    },
    frame: {
      stroke: isBlot ? "rgba(32,18,11,0.35)" : "none",
    },
    hgncBg: {
      visibility: isHgnc ? "visible" : "hidden",
      fill: "#ffffff",
      stroke: "none",
    },
    hgncText: {
      text: node.label || node.symbol,
      fontSize,
      visibility: isHgnc ? "visible" : "hidden",
      ...textFill(toneColor || ink),
    },
    caption: {
      text: node.label || node.symbol,
      fontSize: captionSize,
      visibility: isBlot || isHgnc ? "hidden" : "visible",
      ...textFill(ink),
    },
  }
}

function compartmentAttrs(node) {
  const isFaction = node.shape === "faction"
  const isTallColumn = isFaction && (node.height || 0) >= 650
  const attrs = {
    label: {
      text: isFaction ? String(node.label || "") : String(node.label || "").toUpperCase(),
      letterSpacing: isFaction
        ? isTallColumn
          ? PATHWAY_TYPE_SCALE.colLetterSpacing
          : 0.1
        : PATHWAY_TYPE_SCALE.compLetterSpacing,
      fontWeight: isFaction ? 700 : 600,
    },
  }
  if (node.shape === "faction") {
    const colour = node.color || TEAL
    const align = node.label_align || "left"
    const labelPos =
      align === "right"
        ? {
            textAnchor: "end",
            textVerticalAnchor: "top",
            refX: "100%",
            refX2: -14,
            refY: isTallColumn ? 8 : 5,
            fontSize: isTallColumn ? PATHWAY_TYPE_SCALE.colLabel : PATHWAY_TYPE_SCALE.terrLabel,
          }
        : align === "center"
          ? {
              textAnchor: "middle",
              textVerticalAnchor: "top",
              refX: "50%",
              refX2: 0,
              refY: isTallColumn ? 8 : 5,
              fontSize: isTallColumn ? PATHWAY_TYPE_SCALE.colLabel : PATHWAY_TYPE_SCALE.terrLabel,
            }
          : {
              textAnchor: "start",
              textVerticalAnchor: "top",
              refX: 14,
              refX2: 0,
              refY: isTallColumn ? 8 : 5,
              fontSize: isTallColumn ? PATHWAY_TYPE_SCALE.colLabel : PATHWAY_TYPE_SCALE.terrLabel,
            }
    attrs.body = { stroke: "none", fill: node.fill || tint(colour, 0.08) }
    Object.assign(attrs.label, labelPos, textFill(colour))
    return attrs
  }
  if (node.shape === "membrane" && node.height <= 26) {
    const line = node.color && node.color.toLowerCase() !== "#cbd5e1" ? node.color : "#94a3b8"
    const isDouble = /nuclear/i.test(node.label || "")
    attrs.body = { fill: "transparent", stroke: "none" }
    attrs.top = {
      height: 0.01,
      refY: "50%",
      y: isDouble ? -3.4 : 0,
      fill: "none",
      stroke: line,
      strokeWidth: isDouble ? 3.3 : 3.8,
      strokeLinecap: "round",
      strokeDasharray: "0.01 9",
      refWidth: "100%",
    }
    attrs.bottom = isDouble
      ? {
          height: 0.01,
          refY: "50%",
          y: 3.4,
          fill: "none",
          stroke: line,
          strokeWidth: 3.3,
          strokeLinecap: "round",
          strokeDasharray: "0.01 9",
          refWidth: "100%",
        }
      : { height: 0, fill: "none", stroke: "none" }
    attrs.label = { text: "" }
    return attrs
  }
  if (node.color) {
    attrs.body = { stroke: node.color }
    if (node.shape === "membrane") {
      attrs.top = { fill: node.color }
      attrs.bottom = { fill: node.color }
    }
    if (node.shape === "mitochondrion") attrs.detail = { stroke: node.color }
    Object.assign(attrs.label, textFill(node.color))
  }
  return attrs
}

function enclosingFactionColour(node, factions) {
  return enclosingFaction(node, factions)?.color || ""
}

function graphNodes(document, gridVisible, defsIds, nodeStyle = "portrait") {
  const ink = inkFor(document)
  const factions = document.nodes.filter((n) => n.type === "compartment" && n.shape === "faction")
  const page = {
    id: PAGE_ID,
    shape: PAGE_SHAPE,
    x: 0,
    y: 0,
    width: document.width,
    height: document.height,
    zIndex: -1000,
    attrs: {
      sheet: { fill: pageBackgroundColour(document) },
      grain: { fill: `url(#${defsIds.grain})` },
      grid: { fill: `url(#${defsIds.grid})`, visibility: gridVisible ? "visible" : "hidden" },
    },
    data: { itemType: "page" },
  }
  const nodes = document.nodes.map((node, index) => {
    const base = {
      id: node.id,
      x: node.x,
      y: node.y,
      width: node.width,
      height: node.height,
      zIndex: node.type === "compartment" ? index + 1 : 2000 + index,
      data: { ...node, itemType: node.type },
    }
    if (node.type === "text") return { ...base, shape: TEXT_SHAPE, attrs: textAttrs(node, ink) }
    if (node.type === "molecule")
      return { ...base, shape: MOLECULE_SHAPE, attrs: moleculeAttrs(node, ink) }
    if (node.type === "gauge") return { ...base, shape: GAUGE_SHAPE, attrs: gaugeAttrs(node, ink) }
    if (node.type === "compartment")
      return { ...base, shape: compartmentShape(node.shape), attrs: compartmentAttrs(node) }
    const toneColor = enclosingFactionColour(node, factions) || ink
    return {
      ...base,
      shape: GENE_SHAPE,
      attrs: geneAttrs(node, nodeStyle, ink, toneColor),
    }
  })
  return [page, ...nodes]
}

// An end with a side attaches at that point of the side (lineEnds); an "any"
// end keeps the graph's default, the shortest line to the portrait's edge.
function terminal(cellId, end) {
  if (!end) return { cell: cellId }
  return {
    cell: cellId,
    anchor: { name: end.side, args: { dx: end.dx, dy: end.dy } },
    connectionPoint: { name: "anchor" },
  }
}

function savedTerminal(cellId, anchor, fallbackEnd) {
  if (anchor && Number.isFinite(anchor.dx) && Number.isFinite(anchor.dy)) {
    return {
      cell: cellId,
      anchor: { name: "topLeft", args: { dx: anchor.dx, dy: anchor.dy } },
      connectionPoint: { name: "anchor" },
    }
  }
  return terminal(cellId, fallbackEnd)
}

function readPinnedAnchor(term) {
  if (term?.anchor?.name !== "topLeft") return null
  const dx = Math.round(Number(term.anchor.args?.dx) * 10) / 10
  const dy = Math.round(Number(term.anchor.args?.dy) * 10) / 10
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return null
  return { dx, dy }
}

function graphEdge(edge, background, ink = INK, lines = null, ends = null, smartRoute = false) {
  const drawn = drawnLine(edge, lines)
  const useLiveSmooth = smartRoute || edge.manual_route === true
  return {
    id: edge.id,
    shape: "edge",
    source: savedTerminal(
      edge.from,
      useLiveSmooth ? edge.source_anchor : null,
      useLiveSmooth ? null : ends?.source,
    ),
    target: savedTerminal(
      edge.to,
      useLiveSmooth ? edge.target_anchor : null,
      useLiveSmooth ? null : ends?.target,
    ),
    vertices: edge.vertices || [],
    router: useLiveSmooth ? { name: "normal" } : routerFor(drawn),
    connector: useLiveSmooth ? { name: PATHWAY_CONNECTOR } : connectorFor(drawn, ends),
    attrs: edgeAttrs(edge, false, ink),
    labels: edgeLabels(edge, background, ink),
    zIndex: 1000,
    data: { ...edge, itemType: "relationship" },
  }
}

function documentFromGraph(graph, baseDocument) {
  const nodes = graph
    .getNodes()
    .filter((cell) => cell.getData()?.itemType !== "page")
    .sort((left, right) => (left.getZIndex() || 0) - (right.getZIndex() || 0))
    .map((cell) => {
      const { itemType, ...data } = cell.getData() || {}
      const position = cell.getPosition()
      const size = cell.getSize()
      return {
        ...data,
        id: cell.id,
        type: itemType,
        x: Math.round(position.x),
        y: Math.round(position.y),
        width: Math.round(size.width),
        height: Math.round(size.height),
      }
    })
  const nodeIds = new Set(nodes.map((node) => node.id))
  const edges = graph
    .getEdges()
    .map((cell) => {
      const source = cell.getSourceCellId()
      const target = cell.getTargetCellId()
      const { itemType, ...data } = cell.getData() || {}
      if (!source || !target || !nodeIds.has(source) || !nodeIds.has(target)) return null
      return {
        ...data,
        id: cell.id,
        type: "relationship",
        from: source,
        to: target,
        source_anchor: readPinnedAnchor(cell.getSource()),
        target_anchor: readPinnedAnchor(cell.getTarget()),
        vertices: cell.getVertices().map((point) => ({ x: point.x, y: point.y })),
      }
    })
    .filter(Boolean)
  return { ...baseDocument, nodes, edges }
}

function svgElement(tagName, attributes, parent) {
  const element = window.document.createElementNS("http://www.w3.org/2000/svg", tagName)
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value))
  parent?.append(element)
  return element
}

function installPatterns(graph, ids, gridSize, ink = INK) {
  const line = ink === INK ? "27,114,105" : "241,233,222"
  const defs = graph.view.defs
  defs.querySelector(`#${ids.grid}`)?.remove()
  defs.querySelector(`#${ids.grain}`)?.remove()
  const grid = svgElement(
    "pattern",
    { id: ids.grid, width: gridSize * 5, height: gridSize * 5, patternUnits: "userSpaceOnUse" },
    defs,
  )
  const minor = Array.from({ length: 5 }, (_, step) => step * gridSize)
  svgElement(
    "path",
    {
      d: minor.map((at) => `M ${at} 0 V ${gridSize * 5} M 0 ${at} H ${gridSize * 5}`).join(" "),
      fill: "none",
      stroke: `rgba(${line},0.11)`,
      "stroke-width": 1,
    },
    grid,
  )
  svgElement(
    "path",
    {
      d: `M 0 0 V ${gridSize * 5} M 0 0 H ${gridSize * 5}`,
      fill: "none",
      stroke: `rgba(${line},0.22)`,
      "stroke-width": 1,
    },
    grid,
  )
  const grain = svgElement(
    "pattern",
    { id: ids.grain, width: 512, height: 512, patternUnits: "userSpaceOnUse" },
    defs,
  )
  const image = svgElement(
    "image",
    { width: 512, height: 512, preserveAspectRatio: "none", style: "mix-blend-mode:multiply" },
    grain,
  )
  image.setAttribute("href", GRAIN_URL)
}

let embeddedFontsPromise = null

// A PNG is drawn from the SVG inside an <img>, which cannot see the page's
// web fonts, so the export embeds the two Plex Sans weights it uses.
function embeddedFontCss() {
  embeddedFontsPromise ||= Promise.all(
    Object.entries(FONT_URLS).flatMap(([family, weights]) =>
      weights.map(async ([weight, url]) => {
        const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer())
        let binary = ""
        for (let index = 0; index < bytes.length; index += 0x8000)
          binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000))
        return `@font-face{font-family:"${family}";font-weight:${weight};src:url(data:font/woff2;base64,${btoa(binary)}) format("woff2")}`
      }),
    ),
  )
    .then((faces) => faces.join(""))
    .catch(() => {
      embeddedFontsPromise = null
      return ""
    })
  return embeddedFontsPromise
}

export async function createDiagramEditor({
  container,
  document,
  onChange,
  onSelect,
  onView,
  onPointer,
  onHover,
  onDragStart,
  onDragEnd,
  gridVisible = true,
  snap = true,
  navigationMode = "auto",
  sizeHost = null,
}) {
  const runtime = await loadRuntime()
  // The studio keeps the one undo history (document snapshots) and the
  // keyboard shortcuts, so X6's History and Keyboard plugins stay unused.
  const { Export, Graph, Selection, Snapline, Transform } = runtime
  registerShapes(Graph)

  instanceCounter += 1
  const defsIds = { grid: `icono-grid-${instanceCounter}`, grain: `icono-grain-${instanceCounter}` }
  let baseDocument = document
  let applyingDocument = false
  let activeRelationshipKind = "activation"
  let showGrid = gridVisible
  let snapping = snap
  let currentNodeStyle = document.node_style || "portrait"
  let currentFocusStep = 0
  let smartRouteTimer = 0
  let haloRefreshTimer = 0
  let routeGeneration = 0
  let disposed = false
  let paintingRoute = false

  const isPage = (cell) => cell?.getData?.()?.itemType === "page"
  const itemType = (cell) => cell?.getData?.()?.itemType
  // Genes, molecules and gauges are what a relationship joins.
  const isActor = (cell) => ["gene", "molecule", "gauge"].includes(itemType(cell))

  const graph = new Graph({
    container,
    width: Math.max(1, container.clientWidth || document.width),
    height: Math.max(1, container.clientHeight || document.height),
    background: false,
    // Synchronous rendering: an export or a test never races a half-drawn page.
    async: false,
    grid: { size: snap ? 10 : 1, visible: false },
    // B-1050: the wheel is handled below (X6's own wheel panning never moved
    // the view, so the page scrolled instead).
    // A middle-button drag pans too, as in Figma and Miro.
    panning: { enabled: true, eventTypes: ["leftMouseDown", "rightMouseDown", "mouseWheelDown"] },
    mousewheel: { enabled: false },
    interacting: {
      nodeMovable: (view) => !isPage(view.cell),
      edgeLabelMovable: false,
    },
    connecting: {
      allowBlank: false,
      allowEdge: false,
      allowLoop: false,
      allowMulti: true,
      allowNode: false,
      highlight: true,
      snap: { radius: 40 },
      anchor: "center",
      connectionPoint: { name: "boundary", args: { offset: 3 } },
      router: { name: "normal" },
      connector: { name: "normal" },
      validateConnection({ sourceCell, targetCell, sourcePort, targetPort }) {
        return Boolean(
          sourceCell &&
          targetCell &&
          sourceCell.id !== targetCell.id &&
          isActor(sourceCell) &&
          isActor(targetCell) &&
          sourcePort &&
          targetPort,
        )
      },
      createEdge() {
        return graph.createEdge({ id: edgeId(), shape: "edge", zIndex: 1000 })
      },
    },
    highlighting: {
      magnetAdsorbed: {
        name: "stroke",
        args: { attrs: { fill: "#fbf7f1", stroke: TEAL, strokeWidth: 3 } },
      },
    },
  })

  const selection = new Selection({
    enabled: true,
    rubberband: true,
    multiple: true,
    movable: true,
    pointerEvents: "none",
    showNodeSelectionBox: true,
    showEdgeSelectionBox: false,
    filter: (cell) => !isPage(cell),
  })
  graph.use(selection)
  const snapline = new Snapline({ enabled: snap, sharp: true, tolerance: 8 })
  graph.use(snapline)
  graph.use(
    new Transform({
      rotating: false,
      resizing: {
        enabled: (node) => !isPage(node),
        minWidth: (node) => ({ gene: 72, text: 60, gauge: 160 })[itemType(node)] ?? 40,
        minHeight: (node) => ({ gene: 96, text: 28, gauge: 110 })[itemType(node)] ?? 24,
        maxWidth: (node) =>
          itemType(node) === "gene" ? 240 : itemType(node) === "text" ? 900 : 4000,
        maxHeight: (node) =>
          itemType(node) === "gene" ? 320 : itemType(node) === "text" ? 500 : 4000,
        preserveAspectRatio: (node) => itemType(node) === "gene",
        orthogonal: true,
        restrict: false,
      },
    }),
  )
  graph.use(new Export())
  let gridStep = 10
  installPatterns(graph, defsIds, gridStep, inkFor(baseDocument))

  function syncGridStep() {
    const step = gridStepFor(graph.zoom())
    if (step === gridStep) return
    gridStep = step
    if (snapping) graph.setGridSize(step)
    installPatterns(graph, defsIds, step, inkFor(baseDocument))
  }

  // B-1050: the wheel follows the navigation mode, as Lucidchart's and Miro's
  // Navigation mode (Mouse, Trackpad, Auto) does.
  // - Mouse: the wheel zooms about the pointer; Shift+wheel pans sideways and
  //   Ctrl/Cmd+Shift+wheel pans up and down (Lucidchart's escape hatch).
  // - Trackpad: two fingers pan, a pinch (Ctrl+wheel to the browser) zooms.
  // - Auto: each gesture is classified from its first event and keeps that
  //   device until it stops, so a trackpad's momentum tail can't flip it.
  // The event never reaches the page, so the window never scrolls under the
  // canvas.
  let navigation = navigationMode
  const gesture = { device: "mouse", at: -Infinity }
  function wheelDevice(event) {
    if (navigation !== "auto") return navigation
    const continuing = event.timeStamp - gesture.at < 240
    gesture.at = event.timeStamp
    if (continuing) return gesture.device
    if (event.deltaMode !== 0) gesture.device = "mouse"
    else if (event.deltaX) gesture.device = "trackpad"
    else if (typeof event.wheelDeltaY === "number" && event.wheelDeltaY) {
      // A wheel notch is 120, divided by the display scale on Windows: 109 at
      // 110%, so a bare "multiple of 120" test calls that mouse a trackpad.
      const notches = (Math.abs(event.wheelDeltaY) * (window.devicePixelRatio || 1)) / 120
      gesture.device =
        notches >= 0.95 && Math.abs(notches - Math.round(notches)) < 0.05 ? "mouse" : "trackpad"
    } else gesture.device = Math.abs(event.deltaY) >= 40 ? "mouse" : "trackpad"
    return gesture.device
  }
  function zoomAbout(event, dy) {
    const { tx, ty } = graph.translate()
    const scale = graph.zoom()
    const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale * Math.exp(-dy * 0.0015)))
    if (next === scale) return
    const rect = container.getBoundingClientRect()
    const px = event.clientX - rect.left
    const py = event.clientY - rect.top
    graph.scale(next, next)
    graph.translate(px - ((px - tx) / scale) * next, py - ((py - ty) / scale) * next)
  }
  container.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault()
      // Read deltaMode first: Firefox then reports a mouse's notches as lines.
      const unit =
        event.deltaMode === 1 ? 100 / 3 : event.deltaMode === 2 ? container.clientHeight || 600 : 1
      const dx = event.deltaX * unit
      const dy = event.deltaY * unit
      const device = wheelDevice(event)
      const command = event.ctrlKey || event.metaKey
      const { tx, ty } = graph.translate()
      if (event.shiftKey) {
        // Some browsers turn Shift+wheel into a sideways delta themselves.
        const along = dx || dy
        if (device === "mouse" && command) graph.translate(tx, ty - along)
        else graph.translate(tx - along, ty)
        return
      }
      if (command || device === "mouse") return zoomAbout(event, dy || dx)
      graph.translate(tx - dx, ty - dy)
    },
    { passive: false },
  )

  // Every change passes here, so sided ends (B-1051) follow a drag, a nudge,
  // a layout or an edited relationship before the document is read back.
  // In smart_route documents we never call refreshLineEnds() here (it used to
  // rip every arrow off PATHWAY_CONNECTOR onto X6's plain orth router).
  const emitChange = ({ reroute = false } = {}) => {
    if (applyingDocument || paintingRoute) return
    if (baseDocument.smart_route) {
      if (reroute) scheduleSmartRoute()
      else scheduleHaloRefresh()
    } else {
      refreshLineEnds()
    }
    const next = documentFromGraph(graph, baseDocument)
    baseDocument = next
    onChange?.(next)
  }

  function clearHalos() {
    for (const edge of graph.getEdges()) {
      const view = graph.findViewByCell(edge)
      view?.container?.querySelectorAll(".im-edge-halo").forEach((el) => el.remove())
    }
  }

  function edgeLineElement(view) {
    return (
      view?.findOne?.("line") ||
      view?.container?.querySelector(
        'path[data-edge-line="true"], [selector="line"], path.connection, path:not([stroke="transparent"]):not(.im-edge-halo)',
      ) ||
      null
    )
  }

  // Computes wash-colored crossing halos straight from each edge's live SVG
  // path `d` without moving any edge or touching vertices.
  function refreshHalos() {
    clearHalos()
    if (!baseDocument.smart_route) return
    const edges = [...graph.getEdges()].sort((a, b) => (a.getZIndex() || 0) - (b.getZIndex() || 0))
    const live = []
    for (const edge of edges) {
      const view = graph.findViewByCell(edge)
      const lineEl = edgeLineElement(view)
      const d = lineEl?.getAttribute("d") || ""
      if (!d) continue
      live.push({ id: edge.id, d, edge, view, lineEl })
    }
    const bg = pageBackgroundColour(baseDocument)
    const halosById = buildCrossingHalos(live, factionBgRects(baseDocument, bg), bg)
    for (const item of live) {
      const halos = halosById.get(item.id) || []
      if (!item.view?.container || !halos.length) continue
      const refNode = item.lineEl || item.view.container.lastChild
      for (const h of halos) {
        const halo = window.document.createElementNS("http://www.w3.org/2000/svg", "path")
        halo.setAttribute("class", "im-edge-halo")
        halo.setAttribute("d", h.d)
        halo.setAttribute("stroke", h.stroke)
        halo.setAttribute("stroke-width", "6")
        halo.setAttribute("stroke-linecap", "butt")
        halo.setAttribute("fill", "none")
        halo.setAttribute("pointer-events", "none")
        item.view.container.insertBefore(halo, refNode)
      }
    }
  }

  function scheduleHaloRefresh() {
    window.clearTimeout(haloRefreshTimer)
    haloRefreshTimer = window.setTimeout(() => {
      if (disposed || !baseDocument.smart_route) return
      refreshHalos()
      applyFocusStep(currentFocusStep)
    }, 80)
  }

  function pinnedAnchor(cellId, point) {
    const node = graph.getCellById(cellId)
    if (!node?.isNode() || !point) return { cell: cellId }
    const pos = node.getPosition()
    return {
      cell: cellId,
      anchor: {
        name: "topLeft",
        args: {
          dx: Math.round((point.x - pos.x) * 10) / 10,
          dy: Math.round((point.y - pos.y) * 10) / 10,
        },
      },
      connectionPoint: { name: "anchor" },
    }
  }

  function paintSmartRoute(result) {
    if (!result) return
    paintingRoute = true
    try {
      const allEdges = graph.getEdges()
      const dashedIds = new Set(
        allEdges
          .filter((e) => {
            const d = e.getData() || {}
            return d.pattern === "dashed" || d.kind === "indirect_effect"
          })
          .map((e) => e.id),
      )
      for (const eid of result.orderedEdgeIds) {
        const info = result.byEdgeId.get(eid)
        const edge = graph.getCellById(eid)
        if (!info || !edge) continue
        if (edge.getData()?.manual_route === true) continue
        edge.setSource(pinnedAnchor(info.from, info.p1))
        edge.setTarget(pinnedAnchor(info.to, info.p2))
        edge.setRouter({ name: "normal" })
        edge.setVertices(info.pts.slice(1, -1).map(([x, y]) => ({ x, y })))
        edge.setConnector({
          name: PATHWAY_CONNECTOR,
          args: {
            radius90: info.radius90 ?? DEFAULT_FILLET_RADII.radius90,
            radiusObtuse: info.radiusObtuse ?? DEFAULT_FILLET_RADII.radiusObtuse,
          },
        })
      }
      // Solid edges stay layered over dashed edges (preserving relative order).
      const ordered = [
        ...allEdges.filter((e) => dashedIds.has(e.id)),
        ...allEdges.filter((e) => !dashedIds.has(e.id)),
      ]
      ordered.forEach((edge, idx) => edge.setZIndex(1000 + idx))
      refreshHalos()
    } finally {
      paintingRoute = false
    }
  }

  let hoveredCellId = ""
  function setNodeVisualOpacity(node, op) {
    const data = node.getData() || {}
    const hasImg = Boolean(
      data.asset?.portrait_url || data.asset?.cdn_url || data.asset?.immutable_url,
    )
    node.attr("body/opacity", op)
    node.attr("portrait/opacity", op)
    node.attr("caption/opacity", op)
    node.attr("hgncBg/opacity", op)
    node.attr("hgncText/opacity", op)
    node.attr("fallback/opacity", hasImg ? 0 : op)
    node.attr("label/opacity", op)
  }

  function setEdgeVisualOpacity(edge, op) {
    edge.attr("line/opacity", op)
    const view = graph.findViewByCell(edge)
    view?.container?.querySelectorAll(".im-edge-halo").forEach((el) => {
      el.setAttribute("opacity", String(op))
    })
  }

  function applyVisualOpacities() {
    const litNodes = new Set()
    const litEdges = new Set()
    if (hoveredCellId) {
      const hovered = graph.getCellById(hoveredCellId)
      if (hovered?.isNode() && isActor(hovered)) {
        litNodes.add(hovered.id)
        for (const edge of graph.getEdges()) {
          const s = edge.getSourceCellId()
          const t = edge.getTargetCellId()
          if (s === hovered.id || t === hovered.id) {
            litEdges.add(edge.id)
            litNodes.add(s)
            litNodes.add(t)
          }
        }
      } else if (hovered?.isEdge()) {
        litEdges.add(hovered.id)
        litNodes.add(hovered.getSourceCellId())
        litNodes.add(hovered.getTargetCellId())
      }
    }
    const spotlight = litNodes.size > 0 || litEdges.size > 0
    for (const node of graph.getNodes()) {
      if (isPage(node)) continue
      const data = node.getData() || {}
      if (data.itemType === "compartment" || data.itemType === "text") continue
      const ns = Number(data.step) || 0
      let op = 1
      if (currentFocusStep > 0 && ns > 0) {
        if (ns > currentFocusStep) op = 0
        else if (ns < currentFocusStep) op = 0.36
      }
      if (spotlight && op > 0) op = litNodes.has(node.id) ? 1 : 0.2
      setNodeVisualOpacity(node, op)
    }
    for (const edge of graph.getEdges()) {
      const s = graph.getCellById(edge.getSourceCellId())
      const t = graph.getCellById(edge.getTargetCellId())
      const ss = Number(s?.getData()?.step) || 0
      const ts = Number(t?.getData()?.step) || 0
      let op = 1
      if (currentFocusStep > 0 && (ss > 0 || ts > 0)) {
        const maxS = Math.max(ss, ts)
        if (maxS > currentFocusStep) op = 0
        else if (maxS < currentFocusStep) op = 0.32
      }
      if (spotlight && op > 0) op = litEdges.has(edge.id) ? 1 : 0.16
      setEdgeVisualOpacity(edge, op)
    }
  }

  function applyFocusStep(step = 0) {
    currentFocusStep = Number(step) || 0
    applyVisualOpacities()
  }

  function applyNodeStyle(style = "portrait") {
    currentNodeStyle = ["portrait", "hgnc", "blot"].includes(style) ? style : "portrait"
    const ink = inkFor(baseDocument)
    const doc = documentFromGraph(graph, baseDocument)
    const factions = doc.nodes.filter((n) => n.type === "compartment" && n.shape === "faction")
    for (const node of graph.getNodes()) {
      if (itemType(node) !== "gene") continue
      const data = node.getData() || {}
      const pos = node.getPosition()
      const sz = node.getSize()
      const tone =
        enclosingFactionColour(
          { x: pos.x, y: pos.y, width: sz.width, height: sz.height },
          factions,
        ) || ink
      node.setAttrs(
        geneAttrs({ ...data, width: sz.width, height: sz.height }, currentNodeStyle, ink, tone),
      )
    }
    applyFocusStep(currentFocusStep)
  }

  async function runSmartRoute({ save = false, resetManual = false } = {}) {
    if (disposed || (!save && !baseDocument.smart_route)) return null
    const generation = ++routeGeneration
    const docId = baseDocument.id
    try {
      const Avoid = await loadLibavoid()
      if (disposed || generation !== routeGeneration || baseDocument.id !== docId) return null
      if (!save && !baseDocument.smart_route) return null
      if (resetManual) {
        paintingRoute = true
        try {
          for (const edge of graph.getEdges()) {
            const data = edge.getData() || {}
            if (data.manual_route)
              edge.setData({ ...data, manual_route: false }, { overwrite: true })
          }
        } finally {
          paintingRoute = false
        }
      }
      const doc = documentFromGraph(graph, baseDocument)
      const skipEdgeIds = new Set(doc.edges.filter((e) => e.manual_route === true).map((e) => e.id))
      const res = routeStudioDocument(doc, Avoid, pageBackgroundColour(doc), { skipEdgeIds })
      paintSmartRoute(res)
      applyFocusStep(currentFocusStep)
      if (save) {
        baseDocument = { ...baseDocument, smart_route: true }
        onChange?.(documentFromGraph(graph, baseDocument))
      }
      return res
    } catch (err) {
      console.warn("Studio smart routing unavailable:", err)
      return null
    }
  }

  function scheduleSmartRoute() {
    window.clearTimeout(smartRouteTimer)
    if (disposed || !baseDocument.smart_route) return
    smartRouteTimer = window.setTimeout(() => {
      void runSmartRoute()
    }, 120)
  }

  const selectedEdgeIds = new Set()
  function decorateSelection(selectedCells) {
    for (const edge of graph.getEdges()) {
      const selected = selectedCells.includes(edge)
      const wasSelected = selectedEdgeIds.has(edge.id)
      if (selected !== wasSelected)
        edge.attr("wrap", edgeAttrs(edge.getData() || {}, selected).wrap, { silent: true })
      if (!selected) edge.removeTools()
    }
    selectedEdgeIds.clear()
    for (const cell of selectedCells) if (cell.isEdge()) selectedEdgeIds.add(cell.id)
    const selectedEdge = selectedCells.length === 1 ? selectedCells[0] : null
    if (selectedEdge?.isEdge()) {
      const handles = { snapRadius: 12, attrs: { fill: TEAL, stroke: "#fbf7f1" } }
      // B-1050: draw.io's end handles, a small ring at each end you can drag
      // to another gene. X6's stock arrowhead tools drew two triangles that
      // read as extra arrowheads.
      const end = {
        tagName: "circle",
        attrs: { r: 5, fill: "#fbf7f1", stroke: TEAL, "stroke-width": 2, cursor: "move" },
      }
      const data = selectedEdge.getData() || {}
      const useSegments =
        !baseDocument.smart_route && !data.manual_route && data.routing === "orthogonal"
      selectedEdge.addTools([
        useSegments ? { name: "segments", args: handles } : { name: "vertices", args: handles },
        { name: "source-arrowhead", args: end },
        { name: "target-arrowhead", args: end },
      ])
    }
  }

  graph.on("selection:changed", ({ selected }) => {
    decorateSelection(selected)
    graph.clearTransformWidgets()
    const only = selected.length === 1 ? selected[0] : null
    if (only?.isNode() && !isPage(only)) graph.createTransformWidget(only)
    if (!applyingDocument) onSelect?.(selected.map((cell) => cell.id))
  })
  graph.on("node:moved", () => emitChange({ reroute: true }))
  graph.on("node:resized", () => emitChange({ reroute: true }))
  // The dial is drawn for its box, so it is redrawn while the box changes.
  graph.on("node:change:size", ({ node }) => {
    if (itemType(node) === "gauge")
      node.setAttrs(gaugeAttrs({ ...node.getData(), ...node.getSize() }, inkFor(baseDocument)))
  })
  graph.on("node:removed", () => emitChange({ reroute: true }))
  graph.on("edge:connected", ({ edge, isNew }) => {
    // Dragging an existing arrowhead to another gene keeps the relationship
    // and hands its route back to the router so it connects cleanly.
    if (!isNew) {
      const prev = edge.getData() || {}
      edge.setData(
        { ...prev, manual_route: false, source_anchor: null, target_anchor: null },
        { overwrite: true },
      )
      emitChange({ reroute: true })
      return
    }
    const srcCell = edge.getSourceCell()
    let defaultColor = ""
    if (srcCell?.isNode()) {
      const factions = graph
        .getNodes()
        .filter((n) => itemType(n) === "compartment" && n.getData()?.shape === "faction")
        .map((n) => {
          const pos = n.getPosition()
          const sz = n.getSize()
          return { ...(n.getData() || {}), x: pos.x, y: pos.y, width: sz.width, height: sz.height }
        })
      if (factions.length) {
        const sType = itemType(srcCell)
        if (sType === "gene") {
          const pos = srcCell.getPosition()
          const sz = srcCell.getSize()
          defaultColor = enclosingFactionColour(
            { x: pos.x, y: pos.y, width: sz.width, height: sz.height },
            factions,
          )
        } else {
          defaultColor = "#64748b"
        }
      }
    }
    const data = {
      itemType: "relationship",
      kind: activeRelationshipKind,
      label: "",
      color: defaultColor,
      width: 1.5,
      pattern: "",
      routing: "",
      source_side: "",
      target_side: "",
      jumps: "none",
      head_size: 8,
      opacity: 1,
      label_position: "above",
      label_size: 14,
      label_background: true,
      manual_route: false,
      source_anchor: null,
      target_anchor: null,
      vertices: [],
      evidence: { reference: "", note: "" },
    }
    edge.setData(data, { overwrite: true })
    applyEdge(edge, data)
    emitChange({ reroute: true })
    graph.cleanSelection()
    graph.select(edge)
  })
  graph.on("edge:removed", () => emitChange({ reroute: false }))
  // draw.io per-edge ownership: dragging a vertex locks ONLY that edge to
  // `manual_route: true` and leaves every other arrow completely untouched.
  graph.on("edge:change:vertices", ({ edge }) => {
    if (applyingDocument || paintingRoute) return
    const data = edge.getData() || {}
    if (!data.manual_route) {
      edge.setData({ ...data, manual_route: true }, { overwrite: true })
      edge.setRouter({ name: "normal" })
      if (baseDocument.smart_route) edge.setConnector({ name: PATHWAY_CONNECTOR })
    }
    emitChange({ reroute: false })
  })
  graph.on("blank:click", () => graph.cleanSelection())
  graph.on("cell:dblclick", ({ cell }) => {
    if (itemType(cell) === "text" || itemType(cell) === "relationship")
      onSelect?.([cell.id], { edit: true })
  })
  graph.on("node:mouseenter", ({ node, e }) => {
    if (isActor(node)) {
      hoveredCellId = node.id
      applyVisualOpacities()
      onHover?.(node.id, e)
    }
  })
  graph.on("node:mousemove", ({ node, e }) => {
    if (isActor(node)) onHover?.(node.id, e)
  })
  graph.on("node:mouseleave", () => {
    hoveredCellId = ""
    applyVisualOpacities()
    onHover?.("")
  })
  graph.on("edge:mouseenter", ({ edge, e }) => {
    hoveredCellId = edge.id
    applyVisualOpacities()
    onHover?.(edge.id, e)
  })
  graph.on("edge:mousemove", ({ edge, e }) => {
    onHover?.(edge.id, e)
  })
  graph.on("edge:mouseleave", () => {
    hoveredCellId = ""
    applyVisualOpacities()
    onHover?.("")
  })
  graph.on("scale", () => {
    syncGridStep()
    onView?.()
  })
  graph.on("translate", () => onView?.())
  graph.on("resize", () => onView?.())
  graph.on("node:change:position", () => onView?.())
  graph.on("edge:change:vertices", () => onView?.())
  const handleCanvasPointerDown = () => onDragStart?.()
  const handleCanvasPointerEnd = () => onDragEnd?.()
  container.addEventListener("pointerdown", handleCanvasPointerDown, true)
  window.addEventListener("pointerup", handleCanvasPointerEnd, true)
  window.addEventListener("pointercancel", handleCanvasPointerEnd, true)
  window.addEventListener("blur", handleCanvasPointerEnd)
  container.addEventListener("pointermove", (event) => {
    const point = graph.clientToLocal(event.clientX, event.clientY)
    onPointer?.({ x: Math.round(point.x), y: Math.round(point.y) })
  })

  function selectedNodes() {
    return graph.getSelectedCells().filter((cell) => cell.isNode() && !isPage(cell))
  }

  function nudge(dx, dy) {
    const nodes = selectedNodes()
    if (!nodes.length) return
    for (const node of nodes) node.translate(dx, dy)
    emitChange()
  }

  function applyEdge(edge, data) {
    const ink = inkFor(baseDocument)
    const drawn = drawnLine(data, baseDocument.lines)
    if (!baseDocument.smart_route && !data.manual_route) edge.setRouter(routerFor(drawn))
    edge.attr(edgeAttrs(data, selectedEdgeIds.has(edge.id), ink), { overwrite: true })
    edge.setLabels(edgeLabels(data, pageBackgroundColour(baseDocument), ink))
    if (!baseDocument.smart_route) refreshLineEnds()
  }

  // Sided ends depend on every other end on the same side (they spread) and on
  // where the other ends sit (their order), so a move, a resize or a changed
  // relationship recomputes them all and resets only what changed.
  function refreshLineEnds() {
    const current = documentFromGraph(graph, baseDocument)
    const ends = lineEnds(current)
    for (const data of current.edges) {
      const cell = graph.getCellById(data.id)
      if (!cell) continue
      const end = ends.get(data.id)
      for (const [which, cellId] of [
        ["source", data.from],
        ["target", data.to],
      ]) {
        const next = terminal(cellId, end?.[which])
        const now = which === "source" ? cell.getSource() : cell.getTarget()
        if (JSON.stringify(now) === JSON.stringify(next)) continue
        if (which === "source") cell.setSource(next)
        else cell.setTarget(next)
      }
      cell.setConnector(connectorFor(drawnLine(data, baseDocument.lines), end))
    }
  }

  // Only fields in the patch move or resize the cell: the data copy of x and
  // y goes stale as soon as someone drags the node.
  function applyNode(node, data, patch) {
    if (patch.x !== undefined || patch.y !== undefined) {
      const position = node.getPosition()
      node.position(patch.x ?? position.x, patch.y ?? position.y)
    }
    if (data.itemType !== "gene" && (patch.width !== undefined || patch.height !== undefined)) {
      const size = node.getSize()
      node.resize(patch.width ?? size.width, patch.height ?? size.height)
    }
    if (data.itemType === "text") node.setAttrs(textAttrs(data, inkFor(baseDocument)))
    if (data.itemType === "molecule") node.setAttrs(moleculeAttrs(data, inkFor(baseDocument)))
    if (data.itemType === "gauge")
      node.setAttrs(gaugeAttrs({ ...data, ...node.getSize() }, inkFor(baseDocument)))
    if (data.itemType === "compartment") {
      node.setAttrs(compartmentAttrs(data))
      // The shape is the registered X6 shape; changing it means a new cell.
      if (node.shape !== compartmentShape(data.shape)) return false
    }
    if (data.itemType === "gene" && patch.width !== undefined) {
      node.attr("fallback/fontSize", Math.max(12, Math.round(patch.width / 6.5)))
      node.resize(patch.width, Math.round(patch.width * (4 / 3)))
    }
    return true
  }

  function fitDiagram() {
    if (!container.clientWidth || !container.clientHeight) return
    graph.zoomToRect(
      { x: -40, y: -40, width: baseDocument.width + 80, height: baseDocument.height + 80 },
      { maxScale: 1.5, minScale: 0.1 },
    )
  }

  function fitSelection() {
    const cells = graph.getSelectedCells()
    if (!cells.length) return fitDiagram()
    const box = graph.getCellsBBox(cells)
    if (box) graph.zoomToRect(box.inflate(60), { maxScale: 2, minScale: 0.1 })
  }

  // Reloading the graph keeps (or sets) the selection quietly and reports it
  // once, so the studio's panels render a single time per document.
  async function setDocument(nextDocument, { fit = false, select } = {}) {
    window.clearTimeout(smartRouteTimer)
    window.clearTimeout(haloRefreshTimer)
    routeGeneration += 1
    applyingDocument = true
    const sameSize =
      baseDocument.width === nextDocument.width && baseDocument.height === nextDocument.height
    if (baseDocument.id !== nextDocument.id) currentFocusStep = 0
    hoveredCellId = ""
    currentNodeStyle = nextDocument.node_style || "portrait"
    baseDocument = nextDocument
    const selectedIds = Array.isArray(select)
      ? select
      : graph.getSelectedCells().map((cell) => cell.id)
    graph.cleanSelection()
    graph.clearTransformWidgets()
    selectedEdgeIds.clear()
    graph.clearCells({ silent: true })
    const background = pageBackgroundColour(nextDocument)
    const ink = inkFor(nextDocument)
    installPatterns(graph, defsIds, gridStep, ink)
    const ends = lineEnds(nextDocument)
    graph.fromJSON({
      nodes: graphNodes(nextDocument, showGrid, defsIds, currentNodeStyle),
      edges: nextDocument.edges.map((edge) =>
        graphEdge(
          edge,
          background,
          ink,
          nextDocument.lines,
          ends.get(edge.id),
          Boolean(nextDocument.smart_route),
        ),
      ),
    })
    const keep = selectedIds.map((id) => graph.getCellById(id)).filter(Boolean)
    if (keep.length) graph.select(keep)
    applyingDocument = false
    onSelect?.(keep.map((cell) => cell.id))
    if (fit || !sameSize) fitDiagram()
    const needsInitialRoute =
      nextDocument.smart_route &&
      nextDocument.edges.some(
        (edge) => !edge.manual_route && (!edge.source_anchor || !edge.target_anchor),
      )
    if (needsInitialRoute) {
      await runSmartRoute()
    } else {
      if (nextDocument.smart_route) refreshHalos()
      if (currentFocusStep > 0) applyFocusStep(currentFocusStep)
    }
    onView?.()
  }

  await setDocument(document, { fit: true, select: [] })

  // X6 pins the container to inline pixel sizes, so watching the container
  // itself never sees a panel open or close. The studio passes the canvas
  // area as `sizeHost`; the graph fills it, less the container's ruler offset.
  function syncSize() {
    const host = sizeHost || container
    const width = Math.max(1, host.clientWidth - (sizeHost ? container.offsetLeft : 0))
    const height = Math.max(1, host.clientHeight - (sizeHost ? container.offsetTop : 0))
    if (width !== graph.options.width || height !== graph.options.height) {
      graph.resize(width, height)
      onView?.()
    }
  }
  const resizeObserver = new ResizeObserver(syncSize)
  resizeObserver.observe(sizeHost || container)
  syncSize()

  function exportOptions(stylesheet = "") {
    const snapshot = documentFromGraph(graph, baseDocument)
    const metadata = JSON.stringify({
      schema_version: snapshot.schema_version,
      title: snapshot.title,
      notation: "KEGG pathway notation",
      assets: snapshot.nodes
        .filter((node) => node.type === "gene")
        .map((node) => ({ node_id: node.id, symbol: node.symbol, ...node.asset })),
      references: diagramReferences(snapshot),
    })
    return {
      preserveDimensions: { width: snapshot.width, height: snapshot.height },
      viewBox: { x: 0, y: 0, width: snapshot.width, height: snapshot.height },
      copyStyles: false,
      stylesheet,
      beforeSerialize(svg) {
        // B-1050: X6 clones the live SVG with the viewport's on-screen zoom
        // and pan still on it, so every export came out scaled and shifted by
        // wherever the reader had left the view (a 2x PNG drew the page at
        // 0.89x in its top-left corner). The viewBox alone places the page.
        svg.querySelector(".x6-graph-svg-viewport")?.removeAttribute("transform")
        svg.querySelector(`[data-cell-id="${PAGE_ID}"]`)?.remove()
        svg.querySelector(`#${defsIds.grid}`)?.remove()
        svg.querySelector(`#${defsIds.grain}`)?.remove()
        // X6 inlines every portrait so the file opens offline (Illustrator,
        // Inkscape, a journal's system), but writes each one twice; keep one.
        for (const image of svg.querySelectorAll("image[href]")) {
          if (image.getAttribute("xlink:href")) image.removeAttribute("href")
        }
        for (const element of svg.querySelectorAll(
          ".x6-port, .x6-cell-tools, .x6-widget-transform, .x6-widget-selection",
        ))
          element.remove()
        const background = svgElement("rect", {
          width: snapshot.width,
          height: snapshot.height,
          fill: pageBackgroundColour(snapshot),
        })
        svg.insertBefore(background, svg.firstChild)
        const metadataNode = svgElement("metadata", {})
        metadataNode.textContent = metadata
        svg.insertBefore(metadataNode, background.nextSibling)
        const title = svgElement("title", {})
        title.textContent = snapshot.title
        svg.insertBefore(title, metadataNode.nextSibling)
        return svg
      },
    }
  }

  function downloadUrl(url, fileName) {
    const link = window.document.createElement("a")
    link.href = url
    link.download = fileName
    link.hidden = true
    window.document.body.append(link)
    link.click()
    link.remove()
  }

  function align(mode) {
    const nodes = selectedNodes()
    if (nodes.length < 2) return
    const boxes = nodes.map((node) => node.getBBox())
    const left = Math.min(...boxes.map((box) => box.x))
    const right = Math.max(...boxes.map((box) => box.x + box.width))
    const top = Math.min(...boxes.map((box) => box.y))
    const bottom = Math.max(...boxes.map((box) => box.y + box.height))
    nodes.forEach((node, index) => {
      const box = boxes[index]
      const position = { x: box.x, y: box.y }
      if (mode === "left") position.x = left
      if (mode === "center") position.x = (left + right) / 2 - box.width / 2
      if (mode === "right") position.x = right - box.width
      if (mode === "top") position.y = top
      if (mode === "middle") position.y = (top + bottom) / 2 - box.height / 2
      if (mode === "bottom") position.y = bottom - box.height
      node.position(Math.round(position.x), Math.round(position.y))
    })
    emitChange()
  }

  function distribute(axis) {
    const nodes = selectedNodes()
    if (nodes.length < 3) return
    const key = axis === "vertical" ? "y" : "x"
    const size = axis === "vertical" ? "height" : "width"
    const items = nodes.map((node) => ({ node, box: node.getBBox() }))
    items.sort((left, right) => left.box[key] - right.box[key])
    const first = items[0].box
    const last = items[items.length - 1].box
    const total = items.reduce((sum, item) => sum + item.box[size], 0)
    const gap = (last[key] + last[size] - first[key] - total) / (items.length - 1)
    let cursor = first[key]
    for (const item of items) {
      const position = { x: item.box.x, y: item.box.y }
      position[key] = Math.round(cursor)
      item.node.position(position.x, position.y)
      cursor += item.box[size] + gap
    }
    emitChange()
  }

  function order(direction) {
    const cells = graph.getSelectedCells().filter((cell) => !isPage(cell))
    if (!cells.length) return
    for (const cell of cells) {
      if (direction === "front") cell.toFront()
      else cell.toBack()
      // The sheet always stays at the very back.
      if (direction === "back" && cell.getZIndex() <= -1000) cell.setZIndex(-999)
    }
    graph.getCellById(PAGE_ID)?.setZIndex(-1000)
    emitChange()
  }

  return {
    graph,
    setDocument,
    select(ids) {
      const list = (Array.isArray(ids) ? ids : [ids]).filter(Boolean)
      const cells = list.map((id) => graph.getCellById(id)).filter(Boolean)
      graph.cleanSelection()
      if (cells.length) graph.select(cells)
    },
    selectedIds: () => graph.getSelectedCells().map((cell) => cell.id),
    setNodeStyle(style) {
      baseDocument = { ...baseDocument, node_style: style }
      applyNodeStyle(style)
      onChange?.(documentFromGraph(graph, baseDocument))
    },
    setFocusStep: applyFocusStep,
    routePathways: (options = {}) =>
      runSmartRoute({ save: true, resetManual: options.resetManual }),
    layoutLabels() {
      const current = documentFromGraph(graph, baseDocument)
      const res = layoutStudioLabels(current)
      if (res.moved > 0) {
        for (const nextNode of res.document.nodes) {
          const cell = graph.getCellById(nextNode.id)
          if (!cell?.isNode()) continue
          const prev = cell.getData() || {}
          if (nextNode.type === "compartment" && nextNode.shape === "faction") {
            if ((prev.label_align || "left") !== (nextNode.label_align || "left")) {
              cell.setData({ ...prev, label_align: nextNode.label_align }, { overwrite: true })
              cell.setAttrs(compartmentAttrs(nextNode))
            }
          } else if (nextNode.type === "text") {
            const pos = cell.getPosition()
            if (Math.abs(pos.x - nextNode.x) > 0.5 || prev.align !== nextNode.align) {
              cell.setPosition(nextNode.x, pos.y)
              cell.setData({ ...prev, align: nextNode.align }, { overwrite: true })
              cell.setAttrs(textAttrs(nextNode, inkFor(baseDocument)))
            }
          }
        }
      }
      emitChange({ reroute: Boolean(baseDocument.smart_route) })
      return { moved: res.moved, fallbacks: res.fallbacks, locked: res.locked }
    },
    applyFactionColors() {
      const current = documentFromGraph(graph, baseDocument)
      const factions = current.nodes.filter(
        (n) => n.type === "compartment" && n.shape === "faction",
      )
      if (!factions.length) return 0
      const nodeById = new Map(current.nodes.map((n) => [n.id, n]))
      let changed = 0
      for (const e of current.edges) {
        const src = nodeById.get(e.from)
        if (!src) continue
        const originColor = src.type === "gene" ? enclosingFactionColour(src, factions) : ""
        const target = src.type === "gene" ? originColor || "#64748b" : "#64748b"
        if (e.color && src.type === "gene" && matchesFactionColour(e.color, originColor)) continue
        if (!target || String(e.color || "").toLowerCase() === target.toLowerCase()) continue
        const cell = graph.getCellById(e.id)
        if (!cell?.isEdge()) continue
        const next = { ...(cell.getData() || {}), color: target }
        cell.setData(next, { overwrite: true })
        applyEdge(cell, next)
        changed += 1
      }
      if (changed > 0) emitChange({ reroute: false })
      return changed
    },
    resetEdgeRoute(id) {
      const edge = graph.getCellById(id)
      if (!edge?.isEdge()) return
      const data = edge.getData() || {}
      paintingRoute = true
      try {
        edge.setData(
          { ...data, manual_route: false, source_anchor: null, target_anchor: null },
          { overwrite: true },
        )
        edge.setVertices([])
        if (!baseDocument.smart_route) {
          edge.setSource({ cell: edge.getSourceCellId() })
          edge.setTarget({ cell: edge.getTargetCellId() })
        }
      } finally {
        paintingRoute = false
      }
      if (baseDocument.smart_route) {
        void runSmartRoute({ save: true })
      } else {
        refreshLineEnds()
        emitChange({ reroute: false })
      }
    },
    setRelationshipKind(kind) {
      activeRelationshipKind = kind
    },
    // Style patches go straight to the X6 cell so a slider drag is one cheap
    // repaint; the document is rebuilt from the graph afterwards.
    updateItem(id, patch) {
      const cell = graph.getCellById(id)
      if (!cell || isPage(cell)) return
      const data = { ...(cell.getData() || {}), ...patch }
      if (patch.evidence) data.evidence = { ...(cell.getData()?.evidence || {}), ...patch.evidence }
      cell.setData(data, { overwrite: true })
      let needsReroute = false
      if (cell.isEdge()) {
        if (patch.vertices) {
          paintingRoute = true
          try {
            cell.setVertices(patch.vertices)
          } finally {
            paintingRoute = false
          }
        }
        applyEdge(cell, data)
        needsReroute =
          baseDocument.smart_route &&
          (patch.source_side !== undefined ||
            patch.target_side !== undefined ||
            patch.manual_route === false)
      } else if (!applyNode(cell, data, patch)) {
        return "replace"
      } else {
        needsReroute = true
      }
      emitChange({ reroute: needsReroute })
    },
    reverseEdge(id) {
      const edge = graph.getCellById(id)
      if (!edge?.isEdge()) return
      const prevSource = edge.getSource()
      const prevTarget = edge.getTarget()
      paintingRoute = true
      try {
        edge.setSource(prevTarget)
        edge.setTarget(prevSource)
        edge.setVertices([...edge.getVertices()].reverse())
      } finally {
        paintingRoute = false
      }
      // The end handles belong to the old ends; redraw them on the new ones.
      if (selectedEdgeIds.has(edge.id)) {
        edge.removeTools()
        decorateSelection(graph.getSelectedCells())
      }
      emitChange({ reroute: false })
    },
    edgeAnchor(id) {
      const edge = graph.getCellById(id)
      const view = edge && graph.findViewByCell(edge)
      if (!view?.getPointAtRatio) return null
      const point = view.getPointAtRatio(0.5)
      return point ? graph.localToGraph(point) : null
    },
    nodeRect(id) {
      const node = graph.getCellById(id)
      return node?.isNode() ? graph.localToGraph(node.getBBox()) : null
    },
    view() {
      const { tx, ty } = graph.translate()
      return { scale: graph.zoom(), tx, ty }
    },
    nudge,
    refreshSize: syncSize,
    clientToLocal(x, y) {
      const point = graph.clientToLocal(x, y)
      return { x: Math.round(point.x), y: Math.round(point.y) }
    },
    visibleCentre() {
      const rect = container.getBoundingClientRect()
      const point = graph.clientToLocal(rect.left + rect.width / 2, rect.top + rect.height / 2)
      return { x: Math.round(point.x), y: Math.round(point.y) }
    },
    zoomIn: () => graph.zoom(0.1, { maxScale: MAX_SCALE }),
    zoomOut: () => graph.zoom(-0.1, { minScale: MIN_SCALE }),
    zoomTo: (scale) => graph.zoomTo(Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale))),
    gridStep: () => (snapping ? gridStep : 1),
    zoomToFit: fitDiagram,
    zoomToSelection: fitSelection,
    setTool(tool) {
      if (tool === "pan") selection.disableRubberband()
      else selection.enableRubberband()
      container.classList.toggle("is-pan-tool", tool === "pan")
    },
    setGridVisible(visible) {
      showGrid = visible
      graph.getCellById(PAGE_ID)?.attr("grid/visibility", visible ? "visible" : "hidden")
    },
    setSnap(enabled) {
      snapping = enabled
      graph.setGridSize(enabled ? gridStep : 1)
      if (enabled) snapline.enable()
      else snapline.disable()
    },
    snapEnabled: () => snapping,
    setNavigation(mode) {
      navigation = mode
    },
    align,
    distribute,
    order,
    deleteSelection() {
      const cells = graph.getSelectedCells().filter((cell) => !isPage(cell))
      if (cells.length) graph.removeCells(cells)
    },
    selectAll() {
      graph.select(graph.getCells().filter((cell) => !isPage(cell)))
    },
    async arrange(direction = "horizontal") {
      const { DagreLayout, GridLayout } = runtime
      const genes = graph.getNodes().filter(isActor)
      if (!genes.length) return
      // B-1050: a selected relationship kept its tools and the floating bar
      // where it used to be, so it looked left behind after the layout.
      graph.cleanSelection()
      graph.clearTransformWidgets()
      const useGrid = direction === "grid" || genes.length > 36
      const columns = Math.ceil(Math.sqrt(genes.length * 1.5))
      const gridIndex = new Map(genes.map((node, index) => [node.id, index]))
      const geneSize = genes[0].getSize()
      // B-1045: labels used to collide with portraits because ranks sat 90
      // units apart whatever the label said. The gap now fits the longest label.
      const longestLabel = Math.max(
        0,
        ...graph.getEdges().map((edge) => {
          const data = edge.getData() || {}
          return String(data.label || "").length * (data.label_size || 12) * 0.56
        }),
      )
      const layout = useGrid
        ? new GridLayout({
            begin: [60, 60],
            cols: columns,
            width: columns * (geneSize.width + 70),
            height: Math.ceil(genes.length / columns) * (geneSize.height + 60),
            nodeSize: [geneSize.width, geneSize.height],
            preventOverlap: true,
            condense: true,
            position: (node) => {
              const index = gridIndex.get(String(node.id)) || 0
              const row = Math.floor(index / columns)
              const offset = index % columns
              return { row, col: row % 2 === 0 ? offset : columns - 1 - offset }
            },
          })
        : new DagreLayout({
            rankdir: direction === "vertical" ? "TB" : "LR",
            nodesep: 48,
            ranksep: Math.max(90, Math.ceil(longestLabel) + 56),
            marginx: 60,
            marginy: 60,
            nodeSize: (node) => {
              const cell = graph.getCellById(String(node.id))
              const size = cell?.getSize() || geneSize
              return [size.width, size.height]
            },
          })
      await layout.execute({
        nodes: genes.map((node) => ({ id: node.id })),
        edges: graph.getEdges().map((edge) => ({
          id: edge.id,
          source: edge.getSourceCellId(),
          target: edge.getTargetCellId(),
        })),
      })
      layout.forEachNode((item) => {
        const node = graph.getCellById(String(item.id))
        const size = node?.getSize()
        if (node && size)
          node.position(Math.round(item.x - size.width / 2), Math.round(item.y - size.height / 2))
      })
      for (const edge of graph.getEdges()) {
        edge.removeTools()
        edge.setVertices([])
      }
      layout.destroy()
      const bounds = graph.getCellsBBox(graph.getNodes().filter((node) => !isPage(node)))
      const width = Math.max(baseDocument.width, Math.ceil(bounds.x + bounds.width + 60))
      const height = Math.max(baseDocument.height, Math.ceil(bounds.y + bounds.height + 60))
      if (width !== baseDocument.width || height !== baseDocument.height) {
        baseDocument = { ...baseDocument, width, height }
        graph.getCellById(PAGE_ID)?.resize(width, height)
      }
      emitChange()
      fitDiagram()
    },
    async exportSvg() {
      return graph.toSVGAsync(exportOptions())
    },
    async downloadSvg(fileName) {
      graph.cleanSelection()
      const svg = await graph.toSVGAsync(exportOptions())
      const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml;charset=utf-8" }))
      downloadUrl(url, fileName)
      // Keep the object URL alive long enough for Chromium and Firefox to
      // consume it after the synchronous click dispatch.
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
    },
    async exportPng(scale = 2) {
      graph.cleanSelection()
      const fonts = await embeddedFontCss()
      return graph.toPNGAsync({
        ...exportOptions(fonts),
        serializeImages: true,
        width: baseDocument.width * scale,
        height: baseDocument.height * scale,
        backgroundColor: pageBackgroundColour(baseDocument),
        padding: 0,
      })
    },
    async downloadPng(fileName, scale = 2) {
      downloadUrl(await this.exportPng(scale), fileName)
    },
    updateNodeAssets(updatedNodes = []) {
      const byId = new Map(updatedNodes.map((n) => [n.id, n]))
      const nodes = baseDocument.nodes.map((n) => {
        const next = byId.get(n.id)
        return next && next.type === "gene" ? { ...n, asset: next.asset } : n
      })
      baseDocument = { ...baseDocument, nodes }
      for (const next of updatedNodes) {
        if (next.type !== "gene") continue
        const cell = graph.getCellById(next.id)
        if (!cell) continue
        const portraitUrl = next.asset?.portrait_url || ""
        const blotUrl =
          next.asset?.cdn_url || next.asset?.immutable_url || next.asset?.canonical_url || ""
        const imgUrl = currentNodeStyle === "blot" ? blotUrl || portraitUrl : portraitUrl || blotUrl
        cell.setData({ ...(cell.getData() || {}), asset: next.asset }, { silent: true })
        cell.attr("portrait/xlinkHref", imgUrl)
        cell.attr("portrait/href", imgUrl)
        cell.attr(
          "fallback/visibility",
          currentNodeStyle === "hgnc" || imgUrl ? "hidden" : "visible",
        )
      }
    },
    dispose() {
      disposed = true
      routeGeneration += 1
      window.clearTimeout(smartRouteTimer)
      window.clearTimeout(haloRefreshTimer)
      container.removeEventListener("pointerdown", handleCanvasPointerDown, true)
      window.removeEventListener("pointerup", handleCanvasPointerEnd, true)
      window.removeEventListener("pointercancel", handleCanvasPointerEnd, true)
      window.removeEventListener("blur", handleCanvasPointerEnd)
      resizeObserver.disconnect()
      graph.dispose()
    },
  }
}

export async function exportDiagramWithX6(document) {
  const container = window.document.createElement("div")
  Object.assign(container.style, {
    position: "fixed",
    left: "-10000px",
    top: "0",
    width: `${document.width}px`,
    height: `${document.height}px`,
  })
  window.document.body.append(container)
  const editor = await createDiagramEditor({ container, document, gridVisible: false })
  try {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    return await editor.exportSvg()
  } finally {
    editor.dispose()
    container.remove()
  }
}
