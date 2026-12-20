import assert from 'node:assert/strict'
import PocketBase from 'pocketbase'
import worker from '../cloudflare/public-previews.js'
import { previewUrl, gridPreview, preparePreviews } from '../src/utils/galleryPreviews.js'

const pb = new PocketBase('https://api.prismvisuals.hu')
const pic = { id: 'abc123456789xyz', collectionName: 'pictures', image: 'demo.jpg' }
const edge = previewUrl(pb, pic, '600x0', null, true)
assert.match(edge, /prism-preview/)
assert.match(previewUrl(pb, pic, '600x0', 'private', true), /api\/files\/.*token=private/)
assert.match(gridPreview(pb, pic, 'private').srcSet, /600w, .*1200w/)
const cache = new Map()
globalThis.caches = { open: async () => ({
  match: key => cache.get(key)?.clone(),
  put: (key, response) => cache.set(key, response),
  delete: key => cache.delete(key),
}) }
const pending = []
const call = async (url = edge, headers = {}) => {
  const result = await worker.fetch(new Request(url, { headers }), {}, { waitUntil: p => pending.push(p) })
  await Promise.all(pending)
  assert.equal(result.headers.get('cache-control'), 'private, no-store')
  return result
}
let status = 200
let original = false
const methods = []
globalThis.fetch = async (url, opts) => {
  assert.equal(opts.headers, undefined)
  assert.equal(opts.cache, 'no-store')
  assert.ok(!url.includes('token'))
  methods.push(opts.method)
  const thumb = new URL(url).searchParams.get('thumb')
  return new Response(opts.method === 'HEAD' ? null : 'image', {status, headers: {
    'content-type': 'image/jpeg',
    'content-disposition': 'inline; filename=' + (original ? '' : thumb + '_') + pic.image,
  }})
}
assert.equal((await call(edge + '?token=private')).status, 404)
assert.equal((await call(edge, { Authorization: 'private' })).status, 404)
assert.equal((await call(edge.replace('600x0','1x1'))).status, 404)
assert.equal((await call(edge, { Cookie: 'private' })).headers.get('x-prism-cache'), 'MISS')
assert.equal((await call()).headers.get('x-prism-cache'), 'HIT')
assert.deepEqual(methods, ['GET','HEAD'])
status = 500
assert.equal((await call()).status, 503)
status = 404
assert.equal((await call()).status, 404)
assert.equal(cache.size, 0)
status = 200
original = true
assert.equal((await call()).status, 404)
assert.equal(cache.size, 0)
const warmed = []
globalThis.fetch = async (url, opts) => {
  assert.equal(opts.method, 'HEAD')
  assert.ok(url.includes('token=private') && !url.includes('prism-preview'))
  warmed.push(new URL(url).searchParams.get('thumb'))
  return new Response(null, {headers:{'content-type':'image/jpeg'}})
}
let progress
await preparePreviews(pb, [pic], () => 'private', new AbortController().signal, p => { progress = p })
assert.deepEqual(progress, {done:5,total:5,failed:0})
assert.deepEqual(warmed, ['600x0','1200x0','200x200','600x800','2048x0'])
console.log('Preview and Worker tests passed (mock origin and cache).')
