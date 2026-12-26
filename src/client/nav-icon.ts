/**
 * Give the "网络代理" row in the DSH settings navigation a network icon
 * instead of the shell's fallback gear.
 *
 * The settings shell renders the optional `settings.section.icon` slot
 * beside each section label, addressed by the matching `settings.section`
 * id — the registration id must equal the section id (`dsh-proxy`). The
 * shell supplies the requested square size and whether the section is
 * selected; `currentColor` inherits the row colour, which the shell
 * already switches for the active row. On a shell without that slot the
 * registration simply never renders and the default glyph stays.
 */
import * as React from 'react'

/** Render the plugin's nav icon at the shell-requested size. */
export function navIcon({ size }: { size: number; active: boolean }): React.ReactElement {
  const h = React.createElement
  return h('svg', {
    width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
    strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
  },
    h('rect', { x: 16, y: 16, width: 6, height: 6, rx: 1 }),
    h('rect', { x: 2, y: 16, width: 6, height: 6, rx: 1 }),
    h('rect', { x: 9, y: 2, width: 6, height: 6, rx: 1 }),
    h('path', { d: 'M5 16v-3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3' }),
    h('path', { d: 'M12 12V8' }),
  )
}
