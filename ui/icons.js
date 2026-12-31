// All paths are local constants. Site names and URLs never become SVG or image requests.
const strokes = {
  enlarge: 'M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5M9 15l3-7 3 7m-5-2h4',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  star: 'M12 2.5l3 6.2 7 1-5 4.9 1.2 6.9-6.2-3.3-6.2 3.3L7 14.6l-5-4.9 7-1z',
  layers: 'M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
  shield: 'M12 2l8 3v6q0 7-8 11-8-4-8-11V5zM12 8v4m0 4v-.4',
  import: 'M12 3v12m-5-5 5 5 5-5M3 15v4q0 2 2 2h14q2 0 2-2v-4',
  phone: 'M7 2h10q2 0 2 2v16q0 2-2 2H7q-2 0-2-2V4q0-2 2-2zM10 18h4',
  gear: 'M4 5h16M4 12h16M4 19h16M8 3v4m8 3v4m-7 3v4',
  lock: 'M7 10V7a5 5 0 0 1 10 0v3M6 10h12q2 0 2 2v7q0 2-2 2H6q-2 0-2-2v-7q0-2 2-2M12 14v3',
  filter: 'M3 7h4m4 0h10M3 17h10m4 0h4M7 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0m6 10a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  search: 'M17.5 10.5a7 7 0 1 1-14 0 7 7 0 1 1 14 0zM16 16l5 5',
  sync: 'M20 10A8 8 0 0 0 6 6L3 9m0-5v5h5m-4 5a8 8 0 0 0 14 4l3-3m0 5v-5h-5',
  plus: 'M5 12h14M12 5v14',
  more: 'M5 12h.6M12 12h.6M19 12h.6',
  copy: 'M9 8h10q2 0 2 2v9q0 2-2 2h-9q-2 0-2-2v-9q0-2 2-2M4 16q-1 0-1-2V5q0-2 2-2h9q2 0 2 1',
  eye: 'M2 12Q12-3 22 12 12 27 2 12M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  hide: 'M3 3l18 18M5 8q-2 2-3 4 6 9 14 6M9 6q8-3 13 6l-3 4',
  edit: 'M4 16L17 3q1-1 2 0l2 2q1 1 0 2L8 20l-5 1zM14 6l4 4',
  back: 'M15 5l-7 7 7 7',
  trash: 'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15m-8 4v7m4-7v7',
  person: 'M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21v-1a8 6 0 1 1 16 0v1',
  globe: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M2 12h20M12 2q-9 10 0 20 9-10 0-20',
  note: 'M5 2h14v15l-5 5H5zM14 22v-5h5M8 7h8M8 11h5',
  key: 'M14 14a6 6 0 1 0-4-4l-8 8v4h5v-3h3v-2zM16 8h.5',
}
export function icon(name, cls = '') {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('class', 'glyph ' + cls)
  const path = document.createElementNS(ns, 'path')
  path.setAttribute('d', strokes[name])
  svg.append(path)
  return svg
}
// Geometric seals, chosen deterministically from the hostname or entry name.
const seals = [
  'M12 2 23 22h-6L12 12 7 22H1z',
  'M7 19A5 5 0 0 1 6 9a7 7 0 0 1 13 1 4.6 4.6 0 0 1-1 9z',
  'M12 1 5 10h3l-6 8h8v4h4v-4h8l-6-8h3z',
  'M2 4q5-2 9 1v16q-4-3-9-1zm20 0q-5-2-9 1v16q4-3 9-1z',
  'M2 12 12 2l4 4-6 6 6 6-4 4zm11 0 5-5 5 5-5 5z',
  'M12 8C12-1 1 1 4 8 0 7 0 17 6 16 1 23 12 24 12 16 12 24 23 23 18 16 24 17 24 7 20 8 23 1 12-1 12 8M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  'M3 3h8v8H3zm10 0h8v8h-8zM3 13h8v8H3zm10 0h8v8h-8z',
  'M22 3Q7 2 4 9q-2 5 0 8L15 8 5 20q17 3 17-17',
]
export function emblem(item) {
  let seed = item.name
  try {
    seed = new URL(item.login.uris[0].uri).hostname
  } catch {}
  let hash = 0
  for (const c of seed) hash = (Math.imul(hash, 31) + c.codePointAt(0)) >>> 0
  const tile = document.createElement('i')
  tile.className = 'tile tint' + (hash % 8)
  const svg = icon('grid')
  svg.firstChild.setAttribute('d', seals[(hash >>> 6) % 8])
  svg.firstChild.setAttribute('fill-rule', 'evenodd')
  tile.append(svg)
  return tile
}
