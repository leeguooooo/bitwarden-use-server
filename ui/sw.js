// Cache only the public application shell. Never cache API responses, redirects or user data.
const version = 'keytomo-shell-v77'
const files = [
  '/',
  '/style.css',
  '/mark.svg',
  '/vault-art.svg',
  '/dusk.svg',
  '/icons.js',
  '/app.js',
  '/brand.js',
  '/messages.js',
  '/i18n.js',
  '/extras.js',
  '/storage.js',
  '/migration.js',
  '/import-csv.js',
  '/onepux.js',
  '/import-documents.js',
  '/tools.js',
  '/personal-access.js',
  '/search-panel.js',
  '/generate.js',
  '/words.js',
  '/fields.js',
  '/templates.js',
  '/sites.js',
  '/share.js',
  '/team-client.js',
  '/team-manager.js',
  '/large-type.js',
  '/profiles.js',
  '/field-editor.js',
  '/client.js',
  '/activity.js',
  '/crypto.js',
  '/review.js',
  '/totp.js',
  '/backup.js',
  '/backup-dialog.js',
  '/offline.js',
  '/drafts.js',
  '/biometric.js',
  '/grants.js',
]
self.addEventListener('install', (event) =>
  event.waitUntil(
    (async () => {
      const cache = await caches.open(version)
      await cache.addAll(files.map((file) => new Request(file, { cache: 'reload', redirect: 'error' })))
    })(),
  ),
)
self.addEventListener('activate', (event) =>
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys())
        if ((name.startsWith('keytuft-shell-') || name.startsWith('keytomo-shell-')) && name !== version)
          await caches.delete(name)
      await self.clients.claim()
    })(),
  ),
)
self.addEventListener('fetch', (event) => {
  const req = event.request,
    url = new URL(req.url)
  if (
    req.method !== 'GET' ||
    url.origin !== location.origin ||
    url.search ||
    !files.includes(url.pathname) ||
    req.headers.has('authorization')
  )
    return
  event.respondWith(
    (async () => {
      try {
        return await fetch(req)
      } catch (error) {
        const fallback = await (await caches.open(version)).match(url.pathname)
        if (!fallback) throw error
        return fallback
      }
    })(),
  )
})
