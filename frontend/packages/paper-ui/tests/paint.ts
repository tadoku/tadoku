// Browser measurements for decorative parts that have no accessible name of their own.
// Call these on the accessible link, map, legend item, day or chart that owns the paint.
export function iconBorder(link: Element) {
  const icon = link.querySelector('svg')?.parentElement
  if (!icon) return undefined
  const style = getComputedStyle(icon)
  return { visible: icon.checkVisibility({ opacityProperty: true, visibilityProperty: true }), width: style.borderTopWidth, style: style.borderTopStyle, color: style.borderTopColor }
}

export function dayFills(map: Element, days: string[]) {
  return days.map(date => {
    const cell = map.querySelector(`[data-date="${date}"]`)
    if (!cell?.checkVisibility({ opacityProperty: true, visibilityProperty: true })) throw new Error(`No visible square for ${date}`)
    return getComputedStyle(cell).fill
  })
}

export function legendSwatch(item: Element) {
  const sample = item.firstElementChild
  if (!sample?.checkVisibility({ opacityProperty: true, visibilityProperty: true })) throw new Error(`No visible swatch for ${item.textContent}`)
  return getComputedStyle(sample).backgroundColor
}

export function barFill(column: Element, series: number) {
  const bar = column.querySelector(`[data-series="${series}"]`)
  if (!bar?.checkVisibility({ opacityProperty: true, visibilityProperty: true })) throw new Error(`No visible bar for series ${series}`)
  return getComputedStyle(bar).fill
}

export function totalStroke(chart: Element) {
  const line = Array.from(chart.querySelectorAll<SVGPathElement>('.paper-stacked-bar-chart__total'))
    .find(path => path.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && path.getTotalLength() > 0)
  if (!line) throw new Error('No visible running total')
  return getComputedStyle(line).stroke
}

export function tooltipSwatch(item: Element) {
  const sample = item.firstElementChild
  if (!sample?.checkVisibility({ opacityProperty: true, visibilityProperty: true })) throw new Error(`No visible swatch for ${item.textContent}`)
  const style = getComputedStyle(sample)
  return { fill: style.backgroundColor, edge: parseFloat(style.borderTopWidth) ? style.borderTopColor : style.backgroundColor }
}

export function runningTotalStrokes(chart: Element) {
  return Array.from(chart.querySelectorAll('path'))
    .filter(path => path.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
    .map(path => {
      const style = getComputedStyle(path)
      return { path: path.getAttribute('d'), color: style.stroke, width: parseFloat(style.strokeWidth), length: path.getTotalLength() }
    })
}
