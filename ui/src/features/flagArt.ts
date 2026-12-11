// The flag pictures the app ships, by flag code (features/entityFlag.ts): Twemoji's, one file per flag
// in assets/flags/ (README.md there: where they came from, and their licence).
//
// In the app as data: URLs, never files it asks for: Chrome asks again for a picture with an address
// each time a row holding it is drawn, so scrolling a long Logbook read the same flags over and over,
// and on a Remote page each read is a trip over the network.

const pictures = import.meta.glob<string>('../assets/flags/flag-*.svg', { eager: true, query: '?inline', import: 'default' })

/** Flag code → the picture, as a URL. */
export const FLAG_ART: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(pictures).map(([path, url]) => [path.slice(path.indexOf('flag-') + 5, -'.svg'.length), url]),
)
