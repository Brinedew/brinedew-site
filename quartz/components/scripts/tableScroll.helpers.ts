export interface TableScrollMeasurements {
  scrollWidth: number
  clientWidth: number
  scrollLeft: number
}

export interface TableScrollState {
  isScrollable: boolean
  isScrolledX: boolean
  isScrolledEnd: boolean
}

const OVERFLOW_TOLERANCE_PX = 2
const SCROLL_THRESHOLD_PX = 1

export function classifyTableScrollState({
  scrollWidth,
  clientWidth,
  scrollLeft,
}: TableScrollMeasurements): TableScrollState {
  const isScrollable = clientWidth > 0 && scrollWidth > clientWidth + OVERFLOW_TOLERANCE_PX
  if (!isScrollable) {
    return {
      isScrollable: false,
      isScrolledX: false,
      isScrolledEnd: true,
    }
  }
  const maxScrollLeft = Math.max(0, scrollWidth - clientWidth)
  const clampedScrollLeft = Math.min(Math.max(0, scrollLeft), maxScrollLeft)
  return {
    isScrollable: true,
    isScrolledX: clampedScrollLeft > SCROLL_THRESHOLD_PX,
    isScrolledEnd: clampedScrollLeft >= maxScrollLeft - OVERFLOW_TOLERANCE_PX,
  }
}

export function resolveTableScrollLabel(captionOrHeadingText: string | null | undefined): string {
  const normalized = (captionOrHeadingText ?? "").trim().replace(/\s+/g, " ")
  return normalized ? `Scrollable table: ${normalized}` : "Scrollable table"
}
