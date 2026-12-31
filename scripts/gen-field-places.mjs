#!/usr/bin/env node
// Generate ui/src/features/fieldPlaces.ts: where each Maidenhead field (JN, DM ...) is, as the one to
// three countries most of its stations are in, the most important first.
//
// THE RULE. A country's stations are its calls in the callsign list the FT8 decoder ships with (calls
// spotted in FT8 and FT4), counted by cty.dat's prefixes, and one for each million people, which only
// tells where hardly anybody is spotted. They are spread over the country as its people are: each field
// gets the share of the country's population that lives in it, summed over Natural Earth's populated
// places. A field then names its countries in order of stations: at most THREE, and past the first none
// with less than LEAST of the field's stations.
//   - The USA, Canada, Australia and Brazil add their state or province codes, Russia, China and Japan
//     the prefixes of their call areas, by the same rule (beside another country the second and third
//     add two at most); one country's rows would read alike without. The calls of Russia, China, Japan
//     and Australia are counted by call area, from their digit. A US state's share is by its census
//     population (the places there leave out most suburbs).
//   - An island entity of a country whose mainland is not in the field stands under its own name
//     (HM "Azores", not Portugal). Alaska and Hawaii always do.
//   - A field with land and no place or entity in it has the countries with land there, by its size.
//   - A field with neither has no line.
//
// SOURCES, each download checked against its SHA-256:
//   - Natural Earth v5.1.2, 1:10m populated places and countries: PUBLIC DOMAIN.
//   - US Census Bureau, state population estimates for 2023: a work of the US government, PUBLIC DOMAIN.
//   - In this repository: libtempo/vendor/wsjtx/ALLCALL7.TXT (GPL-3.0; only the number of calls per
//     country is used), crates/propagation/data/cty.dat (MIT) and ui/src/features/entityFlag.ts.
//
// Run:  node scripts/gen-field-places.mjs [--cache DIR]      (deterministic)
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const THREE = 3
const LEAST = 0.03

const NE = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/'
const SOURCES = {
  'ne_10m_populated_places.geojson': [NE, '9b8e3de09048ef00dfc70357dbb9fa324493f214b5e0ae4daf1aa79a8d10116b'],
  'ne_10m_admin_0_countries.geojson': [NE, '239eec57ac17f100a11e2536cffc56752c318b50ae765b0918ff7aab4ce8f255'],
  'NST-EST2023-ALLDATA.csv': ['https://www2.census.gov/programs-surveys/popest/datasets/2020-2023/state/totals/', '8f0733f32bb01e8c60c22e1eb88ed300e54dcd85306debb13521a81e0c53332a'],
}
const cacheArg = process.argv.indexOf('--cache')
const CACHE = cacheArg >= 0 ? process.argv[cacheArg + 1] : join(tmpdir(), 'field-places')
async function source(name) {
  mkdirSync(CACHE, { recursive: true })
  const file = join(CACHE, name)
  const [base, sha] = SOURCES[name]
  if (!existsSync(file)) {
    const res = await fetch(base + name)
    if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`)
    writeFileSync(file, Buffer.from(await res.arrayBuffer()))
  }
  const bytes = readFileSync(file)
  const sum = createHash('sha256').update(bytes).digest('hex')
  if (sum !== sha) throw new Error(`${name}: SHA-256 ${sum}, expected ${sha}`)
  return bytes.toString('utf8')
}
const repo = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

const fieldOf = (lat, lon) => {
  const at = (v, step) => 'ABCDEFGHIJKLMNOPQR'[Math.min(17, Math.floor(v / step))]
  return at(lon + 180, 20) + at(lat + 90, 10)
}

// ── The parts of a country, by Natural Earth's name for its first-level division ────────────
const PARTS = {
  US: `Alabama AL, Arizona AZ, Arkansas AR, California CA, Colorado CO, Connecticut CT, Delaware DE,
    District of Columbia DC, Florida FL, Georgia GA, Idaho ID, Illinois IL, Indiana IN, Iowa IA, Kansas KS,
    Kentucky KY, Louisiana LA, Maine ME, Maryland MD, Massachusetts MA, Michigan MI, Minnesota MN,
    Mississippi MS, Missouri MO, Montana MT, Nebraska NE, Nevada NV, New Hampshire NH, New Jersey NJ,
    New Mexico NM, New York NY, North Carolina NC, North Dakota ND, Ohio OH, Oklahoma OK, Oregon OR,
    Pennsylvania PA, Rhode Island RI, South Carolina SC, South Dakota SD, Tennessee TN, Texas TX, Utah UT,
    Vermont VT, Virginia VA, Washington WA, West Virginia WV, Wisconsin WI, Wyoming WY`,
  CA: `Alberta AB, British Columbia BC, Manitoba MB, New Brunswick NB, Newfoundland and Labrador NL,
    Northwest Territories NT, Nova Scotia NS, Nunavut NU, Ontario ON, Prince Edward Island PE, Québec QC,
    Saskatchewan SK, Yukon YT`,
  AU: `Australian Capital Territory ACT, New South Wales NSW, Northern Territory NT, Queensland QLD,
    South Australia SA, Tasmania TAS, Victoria VIC, Western Australia WA`,
  BR: `Acre AC, Alagoas AL, Amapá AP, Amapi AP, Amazonas AM, Bahia BA, Ceará CE, Distrito Federal DF, Espírito Santo ES,
    Goiás GO, Goi GO, Maranhão MA, Maranh MA, Mato Grosso MT, Mato Grosso do Sul MS, Minas Gerais MG, Pará PA,
    Par PA, Paraíba PB, Paraná PR, Pernambuco PE, Piauí PI, Rio de Janeiro RJ, Rio Grande do Norte RN,
    Rio Grande do Sul RS, Rondônia RO, Rondinia RO, Roraima RR, Santa Catarina SC, São Paulo SP, Sergipe SE,
    Tocantins TO`,
  RU: `Arkhangel'sk UA1, City of St. Petersburg UA1, Karelia UA1, Leningrad UA1, Murmansk UA1, Nenets UA1,
    Novgorod UA1, Pskov UA1, Vologda UA1, Kaliningrad UA2, Belgorod UA3, Bryansk UA3, Ivanovo UA3, Kaluga UA3,
    Kostroma UA3, Kursk UA3, Lipetsk UA3, Moskovsskaya UA3, Moskva UA3, Nizhegorod UA3, Orel UA3, Ryazan' UA3,
    Smolensk UA3, Tambov UA3, Tula UA3, Tver' UA3, Vladimir UA3, Voronezh UA3, Yaroslavl' UA3, Chuvash UA4,
    Kirov UA4, Mariy-El UA4, Mordovia UA4, Penza UA4, Samara UA4, Saratov UA4, Tatarstan UA4, Udmurt UA4,
    Ul'yanovsk UA4, Volgograd UA4, Adygey UA6, Astrakhan' UA6, Chechnya UA6, Dagestan UA6, Ingush UA6,
    Kabardin-Balkar UA6, Kalmyk UA6, Karachay-Cherkess UA6, Krasnodar UA6, North Ossetia UA6, Rostov UA6,
    Stavropol' UA6, Altay UA9, Bashkortostan UA9, Chelyabinsk UA9, Gorno-Altay UA9, Kemerovo UA9,
    Khanty-Mansiy UA9, Komi UA9, Komi-Permyak UA9, Kurgan UA9, Novosibirsk UA9, Omsk UA9, Orenburg UA9,
    Perm' UA9, Sverdlovsk UA9, Tomsk UA9, Tyumen' UA9, Yamal-Nenets UA9, Aga Buryat UA0, Amur UA0, Buryat UA0,
    Chita UA0, Chukchi Autonomous Okrug UA0, Evenk UA0, Irkutsk UA0, Kamchatka UA0, Khabarovsk UA0,
    Khakass UA0, Koryak UA0, Krasnoyarsk UA0, Maga Buryatdan UA0, Primor'ye UA0, Sakha (Yakutia) UA0,
    Sakhalin UA0, Taymyr UA0, Tuva UA0, Ust-Orda Buryat UA0, Yevrey UA0`,
  CN: `Beijing BY1, Heilongjiang BY2, Jilin BY2, Liaoning BY2, Hebei BY3, Nei Mongol BY3, Shanxi BY3,
    Tianjin BY3, Jiangsu BY4, Shandong BY4, Shanghai BY4, Fujian BY5, Jiangxi BY5, Zhejiang BY5, Anhui BY6,
    Henan BY6, Hubei BY6, Guangdong BY7, Guangxi BY7, Hainan BY7, Hunan BY7, Chongqing BY8, Guizhou BY8,
    Sichuan BY8, Yunnan BY8, Gansu BY9, Ningxia Hui BY9, Qinghai BY9, Shaanxi BY9, Xinjiang Uygur BY0,
    Xizang BY0`,
  JP: `Chiba JA1, Gunma JA1, Ibaraki JA1, Kanagawa JA1, Saitama JA1, Tochigi JA1, Tokyo JA1, Yamanashi JA1,
    Aichi JA2, Gifu JA2, Mie JA2, Shizuoka JA2, Hyogo JA3, Kyoto JA3, Nara JA3, Osaka JA3, Shiga JA3,
    Wakayama JA3, Hiroshima JA4, Okayama JA4, Shimane JA4, Tottori JA4, Yamaguchi JA4, Ehime JA5, Kagawa JA5,
    Kochi JA5, Tokushima JA5, Fukuoka JA6, Kagoshima JA6, Kumamoto JA6, Miyazaki JA6, Nagasaki JA6, Oita JA6,
    Okinawa JA6, Saga JA6, Akita JA7, Aomori JA7, Fukushima JA7, Iwate JA7, Miyagi JA7, Yamagata JA7,
    Hokkaido JA8, Fukui JA9, Ishikawa JA9, Toyama JA9, Nagano JA0, Niigata JA0`,
}
const partOf = Object.fromEntries(
  Object.entries(PARTS).map(([c, list]) => [c, new Map(list.split(',').map((s) => /^\s*(.+) (\w+)\s*$/.exec(s).slice(1)))]),
)

// ── The entities, and how many calls each has ───────────────────────────────────────────────
/** Entities named by a region code of their own (the platform's name for it), or by a US state's. */
const OWN = {
  'Alaska': 'US-AK', 'Hawaii': 'US-HI', 'Antarctica': 'AQ', 'Canary Islands': 'IC', 'Martinique': 'MQ',
  'Guadeloupe': 'GP', 'Reunion Island': 'RE', 'Mayotte': 'YT', 'French Guiana': 'GF', 'St. Pierre & Miquelon': 'PM',
  'Western Sahara': 'EH', 'Ascension Island': 'AC', 'Bonaire': 'BQ', 'Svalbard': 'SJ',
  'Tristan da Cunha & Gough': 'TA',
}
/** Entities that are a part of their country and never stand alone. */
const PART = ['Scotland', 'Wales', 'Northern Ireland', 'Asiatic Russia', 'Kaliningrad', 'European Turkey', 'East Malaysia', 'African Italy',
  'Sicily', 'Sardinia', 'Corsica', 'Crete', 'Dodecanese', 'Balearic Islands']
const flags = Object.fromEntries([...repo('ui/src/features/entityFlag.ts').matchAll(/^ {2}(['"])(.+?)\1: '([A-Z]{2}(?:-[A-Z]{2,3})?)',$/gm)].map((m) => [m[2], m[3]]))
/** The part of the country a call is from, by its call area's digit. Russia's 2 is Kaliningrad with an F after it only. */
const areaOf = {
  RU: (d, call) => (/\dF/.test(call) && d === '2' ? 'UA2' : `UA${{ 2: 3, 5: 3, 7: 6, 8: 9 }[d] ?? d}`),
  CN: (d) => `BY${d}`,
  JP: (d, call) => (/^7[K-N]/.test(call) ? 'JA1' : `JA${d}`),
  AU: (d) => ({ 1: 'ACT', 2: 'NSW', 3: 'VIC', 4: 'QLD', 5: 'SA', 6: 'WA', 7: 'TAS', 8: 'NT' })[d],
}
const areaCalls = new Map()
const entities = []
const exact = new Map()
const prefix = new Map()
for (const record of repo('crates/propagation/data/cty.dat').split(';')) {
  const [head, ...rest] = record.trim().split(/\r?\n/)
  if (!head) continue
  const [name, , , , lat, lon] = head.split(':').map((s) => s.trim())
  const e = { name, lat: Number(lat), lon: -Number(lon), code: OWN[name] ?? flags[name]?.slice(0, 2) ?? null, calls: 0 }
  entities.push(e)
  for (const p of rest.join('').split(',')) {
    const call = p.trim().replace(/[([<{~].*$/, '')
    if (call.startsWith('=')) exact.set(call.slice(1), e)
    else if (call) prefix.set(call, e)
  }
}
for (const line of repo('libtempo/vendor/wsjtx/ALLCALL7.TXT').split(/\r?\n/)) {
  const call = line.replace(/,.*$/, '').trim()
  if (!/^[A-Z0-9/]+$/.test(call)) continue
  let e = exact.get(call)
  for (let n = call.length; !e && n > 0; n--) e = prefix.get(call.slice(0, n))
  // KG4 is Guantanamo Bay with two letters after it only.
  if (/^KG4([A-Z]|[A-Z]{3})$/.test(call)) e = prefix.get('K')
  if (!e) continue
  e.calls++
  const area = areaOf[e.code]?.(/\d(?=\D*$)/.exec(call.split('/')[0])?.[0], call)
  if (area) areaCalls.set(`${e.code}:${area}`, (areaCalls.get(`${e.code}:${area}`) ?? 0) + 1)
}
/** The most called entity of each code is its mainland; the others are islands of it. */
const mainland = new Map()
for (const e of entities) if (e.code && !(mainland.get(e.code)?.calls >= e.calls)) mainland.set(e.code, e)
const islands = entities.filter((e) => mainland.get(e.code) !== e && !PART.includes(e.name))
const callsOf = new Map()
for (const e of entities) callsOf.set(e.code ?? e.name, (callsOf.get(e.code ?? e.name) ?? 0) + e.calls)

// ── People, by country and field ────────────────────────────────────────────────────────────
const census = new Map(
  (await source('NST-EST2023-ALLDATA.csv')).split(/\r?\n/).slice(1).map((l) => l.split(',')).filter((c) => c[0] === '040').map((c) => [c[4], Number(c[9])]),
)
const km = (a, b) => {
  const r = Math.PI / 180
  const h = Math.sin(((a.lat - b.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((a.lon - b.lon) * r) / 2) ** 2
  return 12742 * Math.asin(Math.sqrt(h))
}
const NAMED = { Kosovo: 'XK', Somaliland: 'SO', 'Northern Cyprus': 'CY' }
const places = JSON.parse(await source('ne_10m_populated_places.geojson')).features.map(({ properties: p }) => {
  const at = { lat: p.LATITUDE, lon: p.LONGITUDE }
  let code = p.ISO_A2 === '-99' ? NAMED[p.ADM0NAME] : p.ISO_A2
  if (code === 'US' && p.ADM1NAME === 'Alaska') code = 'US-AK'
  if (code === 'US' && p.ADM1NAME === 'Hawaii') code = 'US-HI'
  // New Zealand's islands stand under it: Tokelau and Niue have codes of their own.
  if (/ aggregation$/.test(p.ADM1NAME)) code = [...entities].sort((a, b) => km(a, at) - km(b, at))[0].code
  const own = entities.find((e) => OWN[e.name] && e.code !== code && flags[e.name]?.startsWith(code) && km(e, at) < 500)
  if (own) code = own.code
  const part = partOf[code]?.get(p.ADM1NAME) ?? null
  if (partOf[code] && !part) console.error(`no part: ${code} ${p.ADM1NAME} (${p.NAME})`)
  return { ...at, field: fieldOf(at.lat, at.lon), code, part, state: p.ADM1NAME, people: Math.max(1, p.POP_MAX) }
})
// Tokyo's people there include its suburbs in Chiba, across the field's edge (6.3 million, 2020 census).
const tokyo = places.find((p) => p.code === 'JP' && p.state === 'Tokyo')
tokyo.people -= 6.3e6
places.push({ ...tokyo, lat: 35.6, lon: 140.1, field: fieldOf(35.6, 140.1), state: 'Chiba', people: 6.3e6 })
// The census has the right number of people in each state: scale the state's places to it.
for (const [state, people] of census) {
  const own = places.filter((p) => p.code === 'US' && p.state === state)
  const sum = own.reduce((n, p) => n + p.people, 0)
  for (const p of own) p.people *= people / sum
}

/** field -> country -> { stations, parts: part -> stations } */
const stations = new Map()
const add = (field, code, part, n) => {
  const of = stations.get(field) ?? stations.set(field, new Map()).get(field)
  const c = of.get(code) ?? of.set(code, { n: 0, parts: new Map() }).get(code)
  c.n += n
  if (part) c.parts.set(part, (c.parts.get(part) ?? 0) + n)
}
const peopleOf = new Map()
for (const p of places) for (const k of [p.code, `${p.code}:${p.part}`]) peopleOf.set(k, (peopleOf.get(k) ?? 0) + p.people)
for (const p of places) {
  const byArea = p.code in areaOf
  if (byArea && !p.part) continue
  const k = byArea ? `${p.code}:${p.part}` : p.code
  add(p.field, p.code, p.part, (((byArea ? areaCalls : callsOf).get(k) ?? 0) * p.people) / peopleOf.get(k) + p.people / 1e6)
}
// An entity with no place of its own in its field stands on its point.
for (const e of entities) {
  const field = fieldOf(e.lat, e.lon)
  const code = e.code ?? e.name
  if (e.name === 'Antarctica' || (e.code && mainland.get(e.code) === e && peopleOf.has(code))) continue
  if (!stations.get(field)?.has(code)) add(field, code, null, Math.max(e.calls, 0.1))
}
// An island of a country whose mainland has nobody in the field: the island's own name.
for (const [field, of] of stations)
  for (const [code, c] of [...of]) {
    const main = mainland.get(code)
    if (!main || Object.values(OWN).includes(code)) continue
    const here = islands.filter((e) => e.code === code && fieldOf(e.lat, e.lon) === field)
    const near = places.filter((p) => p.field === field && p.code === code && !here.some((e) => km(e, p) < 500))
    if (!here.length || near.length || fieldOf(main.lat, main.lon) === field) continue
    of.delete(code)
    for (const e of here) of.set(e.name, { n: Math.max(e.calls, 0.1) * (c.n > 0 ? 1 : 0), parts: new Map() })
  }

// ── Land with nobody on it ──────────────────────────────────────────────────────────────────
const land = new Map()
for (const { properties: p, geometry: g } of JSON.parse(await source('ne_10m_admin_0_countries.geojson')).features) {
  const code = /^[A-Z]{2}$/.test(p.ISO_A2_EH) ? p.ISO_A2_EH : p.ISO_A2
  if (!/^[A-Z]{2}$/.test(code)) continue
  const polygons = g.type === 'Polygon' ? [g.coordinates] : g.coordinates
  for (const [ring] of polygons) {
    // Even-odd over a half-degree grid, and the ring's own points for what falls between its lines.
    const hits = new Set()
    const lats = ring.map((q) => q[1])
    for (let lat = Math.ceil(Math.min(...lats) * 2) / 2 + 0.25; lat < Math.max(...lats); lat += 0.5) {
      const xs = []
      for (let i = 0; i + 1 < ring.length; i++) {
        const [x1, y1] = ring[i]
        const [x2, y2] = ring[i + 1]
        if (y1 > lat !== y2 > lat) xs.push(x1 + ((lat - y1) / (y2 - y1)) * (x2 - x1))
      }
      xs.sort((a, b) => a - b)
      for (let i = 0; i + 1 < xs.length; i += 2)
        for (let lon = Math.ceil(xs[i] * 2) / 2; lon < xs[i + 1]; lon += 0.5) hits.add(`${lat},${lon}`)
    }
    const count = (lat, lon, n) => {
      const field = fieldOf(lat, lon)
      const of = land.get(field) ?? land.set(field, new Map()).get(field)
      of.set(code, { area: (of.get(code)?.area ?? 0) + n, at: { lat, lon } })
    }
    for (const h of hits) {
      const [lat, lon] = h.split(',').map(Number)
      count(lat, lon, Math.cos((lat * Math.PI) / 180))
    }
    for (const [lon, lat] of ring) if (Math.abs(lon) < 180 && Math.abs(lat) < 90) count(lat, lon, 1e-6)
  }
}
for (const [field, of] of land)
  if (!stations.has(field))
    for (const [code, { area, at }] of of) {
      const near = entities.filter((e) => e.code === code || flags[e.name]?.startsWith(code)).sort((a, b) => km(a, at) - km(b, at))[0]
      const isle = near && mainland.get(near.code) !== near && !PART.includes(near.name) && !Object.values(OWN).includes(near.code) && km(near, at) < 600
      add(field, isle ? near.name : (near?.code ?? code), null, area)
    }

// ── The words ───────────────────────────────────────────────────────────────────────────────
/** The largest first, at most `max`, and past the first none under LEAST of them all. */
function top(entries, max) {
  const all = entries.reduce((n, [, v]) => n + v, 0)
  const out = []
  for (const [k, v] of [...entries].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))) {
    if (out.length === max || (out.length > 0 && v < LEAST * all)) break
    out.push(k)
  }
  return out
}
const table = [...stations].sort(([a], [b]) => (a < b ? -1 : 1)).map(([field, of]) => {
  const named = top([...of].map(([k, c]) => [k, c.n]), THREE)
  const words = named.map((k, i) => {
    const parts = top([...of.get(k).parts], i > 0 ? 2 : THREE)
    return parts.length ? `${k}:${parts.join(' ')}` : k
  })
  return [field, words.join('|')]
})
if (process.argv.includes('--why')) {
  for (const [field, of] of [...stations].sort(([a], [b]) => (a < b ? -1 : 1)))
    console.log(field, [...of].sort((a, b) => b[1].n - a[1].n).slice(0, 7).map(([k, c]) => `${k} ${c.n.toFixed(1)}${c.parts.size ? ` (${[...c.parts].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([p, n]) => `${p} ${n.toFixed(0)}`).join(', ')})` : ''}`).join(' | '))
}
writeFileSync(
  new URL('../ui/src/features/fieldPlaces.ts', import.meta.url),
  `// GENERATED by scripts/gen-field-places.mjs (its header has the rule and the sources). Do not edit.
//
// Where each Maidenhead field is: the countries most of its stations are in, the most first, between bars. A country
// is its region code, with the codes of its states or call areas after a colon where it fills several fields; US-AK and
// US-HI are the states; an island with no code of its own is its entity's name in the country file. A field that is
// only sea has no line.
export const FIELD_PLACES: Readonly<Record<string, string>> = {
${table.map(([f, w]) => `  ${f}: ${w.includes("'") ? JSON.stringify(w) : `'${w}'`},`).join('\n')}
}
`,
)
console.log(`${table.length} fields`)
