import assert from "node:assert/strict"
import test from "node:test"
import { classifyTableScrollState, resolveTableScrollLabel } from "./tableScroll.helpers"

test("classifyTableScrollState handles non-overflowing and subpixel-tolerant tables", () => {
  assert.deepEqual(
    classifyTableScrollState({ scrollWidth: 630, clientWidth: 630, scrollLeft: 0 }),
    {
      isScrollable: false,
      isScrolledX: false,
      isScrolledEnd: true,
    },
  )
  assert.deepEqual(
    classifyTableScrollState({ scrollWidth: 632, clientWidth: 630, scrollLeft: 0 }),
    {
      isScrollable: false,
      isScrolledX: false,
      isScrolledEnd: true,
    },
  )
  assert.deepEqual(classifyTableScrollState({ scrollWidth: 0, clientWidth: 0, scrollLeft: 0 }), {
    isScrollable: false,
    isScrolledX: false,
    isScrolledEnd: true,
  })
})

test("classifyTableScrollState tracks start, mid-scroll, and right-edge bounds", () => {
  assert.deepEqual(
    classifyTableScrollState({ scrollWidth: 883, clientWidth: 630, scrollLeft: 0 }),
    {
      isScrollable: true,
      isScrolledX: false,
      isScrolledEnd: false,
    },
  )
  assert.deepEqual(
    classifyTableScrollState({ scrollWidth: 883, clientWidth: 630, scrollLeft: 120 }),
    {
      isScrollable: true,
      isScrolledX: true,
      isScrolledEnd: false,
    },
  )
  assert.deepEqual(
    classifyTableScrollState({ scrollWidth: 883, clientWidth: 630, scrollLeft: 253 }),
    {
      isScrollable: true,
      isScrolledX: true,
      isScrolledEnd: true,
    },
  )
})

test("resolveTableScrollLabel formats headings cleanly and provides fallback", () => {
  assert.equal(
    resolveTableScrollLabel("  Taxonomic\n distribution "),
    "Scrollable table: Taxonomic distribution",
  )
  assert.equal(resolveTableScrollLabel("   "), "Scrollable table")
  assert.equal(resolveTableScrollLabel(null), "Scrollable table")
})
