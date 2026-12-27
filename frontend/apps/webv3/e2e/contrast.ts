/** The WCAG contrast ratio of two colours as the browser resolved them, such as `rgb(75, 102, 98)`. */
export function contrast(first: string, second: string) {
  const [lighter, darker] = [first, second].map(color => {
    const [red, green, blue] = color.match(/[\d.]+/g)!.slice(0, 3).map(channel => {
      const value = Number(channel) / 255
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue
  }).sort((left, right) => right - left)
  return (lighter + 0.05) / (darker + 0.05)
}
