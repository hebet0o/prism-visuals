// Deploy ONLY on api.prismvisuals.hu/prism-preview/*, never on /api/*.
const origin = 'https://api.prismvisuals.hu'
const sizes = ['600x800', '600x0', '1200x0', '2048x0']
const noStore = { 'Cache-Control': 'private, no-store' }
const deny = (status = 404) => new Response(null, { status, headers: noStore })

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url)
    const match = /^\/prism-preview\/([a-zA-Z0-9_]{15})\/(\d+x\d+)\/([a-zA-Z0-9_-]+\.[a-zA-Z0-9]+)$/.exec(url.pathname)
    if (url.origin !== origin || request.method !== 'GET' || url.search ||
        request.headers.has('Authorization') || !match || !sizes.includes(match[2])) return deny()
    const [, id, size, file] = match
    const source = origin + '/api/files/pictures/' + id + '/' + file + '?thumb=' + size
    // Construct fresh anonymous requests. No forwarded cookies, tokens or headers.
    const lookup = method => fetch(source, { method, redirect: 'manual', cache: 'no-store' })
    const valid = res => res.status === 200 &&
      /^image\/(jpeg|jpg|png|gif)$/i.test(res.headers.get('content-type')) &&
      res.headers.get('content-disposition')?.includes('filename=' + size + '_' + file)
    try {
      const cache = await caches.open('prism-public-v1')
      const cached = await cache.match(url.href)
      // Recheck PocketBase's file access rule even on a hit. Never serve stale on error.
      const check = await lookup(cached ? 'HEAD' : 'GET')
      if (!valid(check)) {
        if ([401, 403, 404].includes(check.status)) {
          ctx.waitUntil(Promise.all(sizes.map(s => cache.delete(origin + '/prism-preview/' + id + '/' + s + '/' + file))))
        }
        return deny(check.status >= 500 ? 503 : 404)
      }
      const headers = { 'Content-Type': check.headers.get('content-type'), 'X-Content-Type-Options': 'nosniff' }
      const image = cached || new Response(check.body, { headers })
      if (!cached) {
        const copy = image.clone()
        copy.headers.set('Cache-Control', 'public, max-age=3600')
        ctx.waitUntil(cache.put(url.href, copy))
      }
      return new Response(image.body, { headers: {
        ...headers, ...noStore, 'X-Prism-Cache': cached ? 'HIT' : 'MISS',
      } })
    } catch {
      return deny(503)
    }
  },
}
