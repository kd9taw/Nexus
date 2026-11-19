// The two functions the census reads names and roles with. dom-accessibility-api ships its types, but
// its package.json "exports" map has no "types" condition, so this project's bundler resolution
// cannot reach them; this declares exactly what census.testkit.tsx calls, as the library defines it.
declare module 'dom-accessibility-api' {
  /** The element's accessible name, per the W3C Accessible Name and Description Computation. */
  export function computeAccessibleName(root: Element): string
  /** The element's ARIA role: its explicit role, else its implicit one; null when it has none. */
  export function getRole(element: Element): string | null
}
