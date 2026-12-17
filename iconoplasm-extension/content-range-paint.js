;(function (root) {
  "use strict"

  // ARCHITECTURE FENCE [IPD-008]: decorations share the host's own painting surface. Glyphs are never
  // hidden or copied, and scrolling requires no JavaScript position updates.
  function createRangePaint({ documentRef: doc, highlightRuntime: runtime }) {
    const win = doc.defaultView
    const surfaces = new Map()
    const properties = [
      "image",
      "position-x",
      "position-y",
      "size",
      "repeat",
      "origin",
      "clip",
      "attachment",
    ]
    const ownStyles = new WeakMap()
    const dirtySurfaces = new Set()
    const SVG_NS = "http://www.w3.org/2000/svg"
    const XML_ATTRIBUTE_ESCAPES = { "&": "&amp;", '"': "&quot;", "<": "&lt;", ">": "&gt;" }
    // B-1383: one data-URI image per highlighted word makes always-on pages
    // stall while the browser materializes hundreds of image layers. Draw all
    // marks that land on a surface into a few bounded SVG tiles instead.
    const TILE_PADDING_PX = 128
    const TILE_OVERLAP_PX = 128
    const TILE_MIN_HEIGHT_PX = 256
    const TILE_MAX_HEIGHT_PX = 900
    const TILE_TARGET_AREA_PX = 2000000
    const serializer = new win.XMLSerializer()

    function xmlAttribute(value) {
      return String(value).replace(/[&"<>]/g, (character) => XML_ATTRIBUTE_ESCAPES[character])
    }

    function markSurfaceDirty(surface) {
      if (surface) dirtySurfaces.add(surface)
    }

    function restore(surface) {
      for (const property of properties) {
        const name = `background-${property}`
        if (surface.element.style.getPropertyValue(name) !== surface.applied[property]) continue
        const original = surface.original[property]
        if (original.value)
          surface.element.style.setProperty(name, original.value, original.priority)
        else surface.element.style.removeProperty(name)
      }
      ownStyles.set(surface.element, surface.element.getAttribute("style"))
    }

    function selectSurface(parent, rect, bleed) {
      let selected = parent
      for (let element = parent; element; element = element.parentElement) {
        const style = win.getComputedStyle(element)
        const rects = element.getClientRects()
        // B-837: a box split across CSS columns paints its background as one
        // unbroken strip, so a layer placed in its second column lands off to
        // the side and the pill vanishes (Wikipedia's multi-column gene lists).
        if (style.display !== "inline" && rects.length > 1) continue
        // B-837: a table with a caption paints local-attachment layers displaced
        // by the caption height, so a pill placed on the table lands below its
        // word (Wikipedia's captioned gene tables). The table's row group holds
        // the word and renders the layer at the measured coordinates.
        if (element.tagName === "TABLE" && element.caption) {
          const rowGroup = element.tBodies[0]
          const rowBox =
            rowGroup && rowGroup.getClientRects().length === 1
              ? rowGroup.getBoundingClientRect()
              : null
          if (
            rowBox &&
            rowBox.left <= rect.left &&
            rowBox.right >= rect.right &&
            rowBox.top <= rect.top &&
            rowBox.bottom >= rect.bottom
          ) {
            selected = rowGroup
            break
          }
        }
        const opaque =
          style.backgroundColor !== "rgba(0, 0, 0, 0)" && style.backgroundColor !== "transparent"
        // B-1345: a line-wrapped inline element (such as Wikipedia's external
        // citation links with an icon background-image) fragments into multiple
        // line boxes painted as a 1D horizontal strip (slice) or repeated per
        // line (clone). Skip non-opaque or cloned fragmented inline elements so
        // the enclosing block paints at exact 2D coordinates without shifting
        // pills mid-word or clipping later lines. Keep opaque sliced inline
        // elements (e.g., a wrapped <mark>) so the pill stays above their fill;
        // paint() maps those into their horizontal slice strip.
        if (style.display === "inline" && rects.length > 1) {
          const breakMode = style.boxDecorationBreak || style.webkitBoxDecorationBreak || "slice"
          if (!opaque || breakMode === "clone") continue
        }
        const box = element.getBoundingClientRect()
        selected = element
        const scrolling = /(auto|scroll|hidden|clip)/.test(style.overflowX + style.overflowY)
        const independentlyPositioned =
          style.position === "fixed" || style.position === "sticky" || style.transform !== "none"
        const fits =
          style.display !== "inline" &&
          box.left <= rect.left - bleed &&
          box.right >= rect.right + bleed &&
          box.top <= rect.top - bleed &&
          box.bottom >= rect.bottom + bleed
        const backgroundImage = surfaces.get(element)?.baseImage ?? style.backgroundImage
        if (
          opaque ||
          backgroundImage !== "none" ||
          scrolling ||
          independentlyPositioned ||
          fits ||
          element === doc.body
        )
          break
      }
      return selected
    }

    function createShape(
      rect,
      em,
      color,
      seed,
      labelLength,
      roomLeft = Infinity,
      roomRight = Infinity,
    ) {
      const shape = runtime.getCanvasShape()
      const mode = shape.kind
      let bx = em * 0.2,
        by = em * 0.2
      if (mode === "ellipse") {
        const inline = Math.max(
          2,
          Math.max(em * 0.24, rect.width / Math.max(1, labelLength)) *
            shape.inlineBleedCharsPerSide,
        )
        const vertical = Math.max(2, em * shape.verticalBleedEm)
        const transfer = (rect.height + vertical * 2) * shape.crossToInlineTransferRatio
        bx = inline + transfer / 2
        by = vertical - transfer / 2
      }
      const fullWidth = rect.width + bx * 2,
        height = rect.height + by * 2
      const leftCrop = Math.max(0, Math.min(bx, bx - roomLeft))
      const rightCrop = Math.max(0, Math.min(bx, bx - roomRight))
      const width = Math.max(1, fullWidth - leftCrop - rightCrop)
      if (mode === "ellipse") {
        const inner =
          typeof runtime.createRoughEllipseMarkup === "function"
            ? runtime.createRoughEllipseMarkup(fullWidth, height, { seed })
            : Array.from(runtime.createRoughEllipseNode(fullWidth, height, { seed }).childNodes)
                .map((node) => serializer.serializeToString(node))
                .join("")
        return {
          kind: "ellipse",
          width,
          height,
          bx: bx - leftCrop,
          by,
          leftCrop,
          cropped: leftCrop > 0 || rightCrop > 0,
          color,
          inner,
        }
      }

      function rectangle(spread, fill, alpha = 1, stroke = null, strokeWidth = 0, strokeAlpha = 1) {
        return `<rect x="${bx - spread}" y="${by - spread}" width="${
          rect.width + spread * 2
        }" height="${rect.height + spread * 2}" rx="${
          em * (shape.radiusEm || 0) + spread
        }" fill="${xmlAttribute(fill)}" fill-opacity="${alpha}" stroke="${xmlAttribute(
          stroke || "none",
        )}" stroke-width="${strokeWidth}" stroke-opacity="${strokeAlpha}"/>`
      }

      let markup = ""
      if (mode === "pill") {
        const ringWidth = em * (shape.ringSpreadEm - shape.fillSpreadEm)
        markup += rectangle(
          em * shape.fillSpreadEm + ringWidth / 2,
          "none",
          1,
          shape.ringColor,
          ringWidth,
        )
        markup += rectangle(em * shape.fillSpreadEm, color, shape.fillAlpha)
      } else if (mode === "pill-outline") {
        markup += rectangle(
          (em * shape.outerSpreadEm) / 2,
          "none",
          1,
          color,
          em * shape.outerSpreadEm,
          shape.outerAlpha,
        )
        markup += rectangle(
          (-em * shape.innerSpreadEm) / 2,
          "none",
          1,
          shape.innerColor,
          em * shape.innerSpreadEm,
        )
      } else if (mode === "underline") {
        markup += `<rect x="${bx}" y="${
          by + rect.height - em * (shape.bottomInsetEm + shape.thicknessEm)
        }" width="${rect.width}" height="${em * shape.thicknessEm}" fill="${xmlAttribute(color)}"/>`
      }
      return {
        kind: "vector",
        width,
        height,
        bx: bx - leftCrop,
        by,
        leftCrop,
        cropped: leftCrop > 0 || rightCrop > 0,
        inner: markup,
      }
    }

    function shapeMarkup(shape, x, y) {
      if (!shape.cropped) {
        const colorStyle =
          shape.kind === "ellipse" ? ` style="color:${xmlAttribute(shape.color)}"` : ""
        return `<g transform="translate(${x} ${y})"${colorStyle}>${shape.inner}</g>`
      }
      const ellipseAttributes =
        shape.kind === "ellipse"
          ? ` preserveAspectRatio="none" style="color:${xmlAttribute(shape.color)}"`
          : ""
      return `<svg xmlns="${SVG_NS}" x="${x}" y="${y}" width="${shape.width}" height="${
        shape.height
      }" viewBox="${shape.leftCrop} 0 ${shape.width} ${shape.height}"${ellipseAttributes}>${
        shape.inner
      }</svg>`
    }

    function gridKey(grid) {
      return grid.sliced
        ? `sliced:${grid.tileWidth}`
        : `tiled:${grid.tileWidth}:${grid.rowHeight}:${grid.overlap}`
    }

    function buildGrid({ box, canvas, canvasFragments, slicedInline }) {
      if (slicedInline) {
        let stripWidth = 0
        for (const fragment of canvasFragments) stripWidth += fragment.width
        return {
          sliced: true,
          pad: TILE_PADDING_PX,
          tileWidth: Math.max(1, Math.ceil(stripWidth)) + TILE_PADDING_PX * 2,
          rowHeight: 0,
          overlap: 0,
        }
      }
      const contentWidth = Math.max(
        1,
        Number(box.width) || 0,
        Number(canvas.scrollWidth) || 0,
        Number(canvas.clientWidth) || 0,
      )
      const tileWidth = Math.ceil(contentWidth) + TILE_PADDING_PX * 2
      const availableRowHeight = Math.floor(TILE_TARGET_AREA_PX / tileWidth) - TILE_OVERLAP_PX
      const rowHeight = Math.min(
        TILE_MAX_HEIGHT_PX,
        Math.max(TILE_MIN_HEIGHT_PX, availableRowHeight),
      )
      return {
        sliced: false,
        pad: TILE_PADDING_PX,
        tileWidth,
        rowHeight,
        overlap: TILE_OVERLAP_PX,
      }
    }

    function addShapeToTile(surface, shape) {
      const grid = surface.grid
      const row = grid.sliced ? 0 : Math.floor(shape.y / grid.rowHeight)
      let tile = surface.tiles.get(row)
      if (!tile) {
        tile = {
          row,
          originX: -grid.pad,
          originY: grid.sliced ? -grid.pad : row * grid.rowHeight,
          width: grid.tileWidth,
          height: 0,
          shapes: new Set(),
          dirty: true,
          image: "",
        }
        surface.tiles.set(row, tile)
      }
      tile.shapes.add(shape)
      tile.dirty = true
      shape.tile = tile
    }

    function retileSurface(surface) {
      for (const tile of surface.tiles.values()) {
        for (const shape of tile.shapes) shape.tile = null
        tile.shapes.clear()
      }
      surface.tiles.clear()
      for (const entry of surface.entries.values()) {
        for (const shape of entry.shapes) {
          shape.tile = null
          addShapeToTile(surface, shape)
        }
      }
      markSurfaceDirty(surface)
    }

    function syncSurfaceGrid(surface, grid) {
      const key = gridKey(grid)
      if (surface.gridKey === key) return
      surface.grid = grid
      surface.gridKey = key
      retileSurface(surface)
    }

    function detachItemShapes(item) {
      const surface = item.paintSurface
      if (!surface || !item.paintShapes?.length) return
      for (const shape of item.paintShapes) {
        const tile = shape.tile
        if (!tile) continue
        tile.shapes.delete(shape)
        shape.tile = null
        tile.dirty = true
        if (!tile.shapes.size) surface.tiles.delete(tile.row)
      }
      item.paintShapes = []
      markSurfaceDirty(surface)
    }

    function buildTileImage(surface, tile) {
      let maxBottom = 0
      let body = ""
      for (const shape of tile.shapes) {
        if (shape.y + shape.height > maxBottom) maxBottom = shape.y + shape.height
        body += shape.markup
      }
      const grid = surface.grid
      const baselineHeight = grid.sliced ? 0 : grid.rowHeight + grid.overlap
      const height = Math.max(1, Math.ceil(Math.max(baselineHeight, maxBottom - tile.originY)))
      tile.height = height
      const svg = `<svg xmlns="${SVG_NS}" width="${tile.width}" height="${height}" viewBox="${
        tile.originX
      } ${tile.originY} ${tile.width} ${height}" preserveAspectRatio="none">${body}</svg>`
      tile.image = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`
      tile.dirty = false
    }

    function tilePropertyValue(tile, property) {
      switch (property) {
        case "image":
          return tile.image
        case "position-x":
          return `${tile.originX}px`
        case "position-y":
          return `${tile.originY}px`
        case "size":
          return `${tile.width}px ${tile.height}px`
        case "repeat":
          return "no-repeat"
        case "origin":
          return "padding-box"
        case "clip":
          return "border-box"
        default:
          return "local"
      }
    }

    function commit(surface) {
      restore(surface)
      if (!surface.entries.size) {
        surfaces.delete(surface.element)
        return
      }
      const style = win.getComputedStyle(surface.element)
      const base = Object.fromEntries(
        properties.map((property) => [property, style.getPropertyValue(`background-${property}`)]),
      )
      surface.baseImage = base.image
      const tiles = [...surface.tiles.values()]
        .filter((tile) => tile.shapes.size)
        .sort((a, b) => a.row - b.row)
      if (!tiles.length) {
        surfaces.delete(surface.element)
        return
      }
      for (const tile of tiles) {
        if (tile.dirty || !tile.image) buildTileImage(surface, tile)
      }
      for (const property of properties) {
        const name = `background-${property}`
        surface.original[property] = {
          value: surface.element.style.getPropertyValue(name),
          priority: surface.element.style.getPropertyPriority(name),
        }
        const layers = tiles.map((tile) => tilePropertyValue(tile, property)).join(", ")
        surface.element.style.setProperty(name, `${layers}, ${base[property]}`, "important")
        surface.applied[property] = surface.element.style.getPropertyValue(name)
      }
      // Materialize our local image values while the extension's isolated-world
      // policy owns the style calculation. A later host read can otherwise
      // resolve these extension-generated images under the page's img-src policy.
      // This is a style read, not a layout/scroll-position synchronization loop.
      win.getComputedStyle(surface.element).backgroundImage
      ownStyles.set(surface.element, surface.element.getAttribute("style"))
    }

    function remove(item) {
      const surface = item.paintSurface
      if (!surface) return
      detachItemShapes(item)
      surface.entries.delete(item)
      item.paintSurface = null
      markSurfaceDirty(surface)
    }

    function paint(item, color, seed) {
      const range = item.range
      const parent = range.startContainer.parentElement
      const em = parseFloat(win.getComputedStyle(parent).fontSize) || 16
      const rectangles = [...range.getClientRects()].filter(
        (rect) => rect.width > 0 && rect.height > 0,
      )
      const bounds = range.getBoundingClientRect()
      const element = selectSurface(parent, bounds, em)
      if (item.paintSurface?.element !== element) remove(item)
      let surface = surfaces.get(element)
      if (!surface) {
        surface = {
          element,
          entries: new Map(),
          tiles: new Map(),
          original: {},
          applied: {},
          grid: null,
          gridKey: "",
        }
        surfaces.set(element, surface)
      }
      const rootStyle = win.getComputedStyle(doc.documentElement)
      const rootImage = surfaces.get(doc.documentElement)?.baseImage ?? rootStyle.backgroundImage
      const bodyCanvas =
        element === doc.body &&
        rootImage === "none" &&
        (rootStyle.backgroundColor === "rgba(0, 0, 0, 0)" ||
          rootStyle.backgroundColor === "transparent")
      const canvas = bodyCanvas ? doc.documentElement : element
      const canvasStyle = win.getComputedStyle(canvas)
      const canvasFragments =
        canvasStyle.display === "inline"
          ? [...canvas.getClientRects()].filter((r) => r.width > 0 && r.height > 0)
          : []
      const slicedInline = canvasFragments.length > 1
      const box = canvas.getBoundingClientRect()
      const documentCanvas = canvas === doc.documentElement
      const scrollLeft = documentCanvas ? 0 : element.scrollLeft
      const scrollTop = documentCanvas ? 0 : element.scrollTop
      const borderLeft = slicedInline
        ? parseFloat(canvasStyle.borderLeftWidth) || 0
        : canvas.clientLeft
      const borderTop = slicedInline
        ? parseFloat(canvasStyle.borderTopWidth) || 0
        : canvas.clientTop
      const rtlInline = slicedInline && canvasStyle.direction === "rtl"
      const grid = buildGrid({ box, canvas, canvasFragments, slicedInline })
      syncSurfaceGrid(surface, grid)
      detachItemShapes(item)

      const shapeData = rectangles.map((rect) => {
        if (!slicedInline) {
          const shape = createShape(rect, em, color, seed, range.toString().length)
          const x = rect.left - box.left + scrollLeft - borderLeft - shape.bx
          const y = rect.top - box.top + scrollTop - borderTop - shape.by
          return { shape, x, y }
        }
        const midX = rect.left + rect.width / 2
        const midY = rect.top + rect.height / 2
        let fragmentIndex = 0
        let bestScore = Infinity
        for (let i = 0; i < canvasFragments.length; i += 1) {
          const fragment = canvasFragments[i]
          const dx =
            midX < fragment.left
              ? fragment.left - midX
              : midX > fragment.right
                ? midX - fragment.right
                : 0
          const dy =
            midY < fragment.top
              ? fragment.top - midY
              : midY > fragment.bottom
                ? midY - fragment.bottom
                : 0
          const score = dy * 1000 + dx
          if (score < bestScore) {
            bestScore = score
            fragmentIndex = i
          }
        }
        const fragment = canvasFragments[fragmentIndex]
        let stripBefore = 0
        if (rtlInline) {
          for (let j = fragmentIndex + 1; j < canvasFragments.length; j += 1) {
            stripBefore += canvasFragments[j].width
          }
        } else {
          for (let j = 0; j < fragmentIndex; j += 1) {
            stripBefore += canvasFragments[j].width
          }
        }
        const roomLeft = Math.max(0, rect.left - fragment.left)
        const roomRight = Math.max(0, fragment.right - rect.right)
        const shape = createShape(
          rect,
          em,
          color,
          seed,
          range.toString().length,
          roomLeft,
          roomRight,
        )
        const x = stripBefore + (rect.left - fragment.left) - borderLeft - shape.bx
        const y = rect.top - fragment.top - borderTop - shape.by
        return { shape, x, y }
      })

      if (!shapeData.length) {
        remove(item)
        return
      }
      const shapes = []
      for (const { shape, x, y } of shapeData) {
        const paintedShape = {
          x,
          y,
          width: shape.width,
          height: shape.height,
          markup: shapeMarkup(shape, x, y),
          tile: null,
        }
        shapes.push(paintedShape)
      }
      surface.entries.set(item, { shapes })
      for (const paintedShape of shapes) addShapeToTile(surface, paintedShape)
      item.paintSurface = surface
      item.paintShapes = shapes
      markSurfaceDirty(surface)
      return true
    }

    function flush() {
      for (const surface of dirtySurfaces) commit(surface)
      dirtySurfaces.clear()
    }

    return {
      paint,
      remove,
      flush,
      ownsMutation: (record) =>
        record.type === "attributes" &&
        record.attributeName === "style" &&
        ownStyles.has(record.target) &&
        ownStyles.get(record.target) === record.target.getAttribute("style"),
    }
  }
  root.IconoplasmRangePaint = { createRangePaint }
})(globalThis)
