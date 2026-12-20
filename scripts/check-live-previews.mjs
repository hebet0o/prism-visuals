import sharp from 'sharp'
const base = 'https://api.prismvisuals.hu'
const filter = encodeURIComponent('isVisible = true && gallery.isVisible = true')
const list = await fetch(base + '/api/collections/pictures/records?perPage=1&fields=id,image&filter=' + filter)
if (!list.ok) throw Error('Public API: HTTP ' + list.status)
const picture = (await list.json()).items[0]
if (!picture) throw Error('No public photo available')
let failed = false
for (const size of ['200x200','600x800','600x0','1200x0','2048x0']) {
  const url = base + '/api/files/pictures/' + picture.id + '/' + encodeURIComponent(picture.image) + '?thumb=' + size
  const head = await fetch(url, {method:'HEAD'})
  if (!head.ok || !head.headers.get('content-disposition')?.includes('filename=' + size + '_')) {
    console.error(size, 'Missing thumbnail or original returned. HTTP', head.status)
    failed = true
    continue
  }
  const res = await fetch(url)
  const bytes = Buffer.from(await res.arrayBuffer())
  const {width,height} = await sharp(bytes).metadata()
  const [w,h] = size.split('x').map(Number)
  const ok = width <= w && (!h || height <= h) && res.headers.get('cache-control')?.includes('no-store')
  console.log(size, width + 'x' + height, bytes.length, 'bytes', ok ? 'OK' : 'CHECK SIZE / CACHE HEADERS')
  if (!ok) failed = true
}
if (process.argv.includes('--edge')) {
  const url = base + '/prism-preview/' + picture.id + '/600x0/' + encodeURIComponent(picture.image)
  let hit = false
  for (let i=0;i<3 && !hit;i++) {
    if (i) await new Promise(resolve => setTimeout(resolve, 1200))
    const res = await fetch(url)
    await res.arrayBuffer()
    const result = res.headers.get('x-prism-cache')
    console.log('Worker', res.status, result)
    hit = res.ok && result === 'HIT' && res.headers.get('cache-control')?.includes('no-store')
  }
  if (!hit) failed = true
}
if (failed) process.exitCode = 1
