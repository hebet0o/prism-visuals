// Only public callers omit the token. Never send credentials to the CDN route.
export function previewUrl(pb, picture, thumb, token, edge = import.meta.env?.VITE_PUBLIC_PREVIEW_CACHE === 'true') {
  if (edge && !token && pb.baseURL === 'https://api.prismvisuals.hu' &&
      /^[a-zA-Z0-9_]{15}$/.test(picture.id) && /^[a-zA-Z0-9_-]+\.(jpe?g|png|gif)$/i.test(picture.image)) {
    return `https://api.prismvisuals.hu/prism-preview/${picture.id}/${thumb}/${picture.image}`
  }
  return pb.files.getURL(picture, picture.image, { thumb, ...(token && { token }) })
}

// On Worker failure, ask PocketBase directly, still anonymously and subject to its rules.
export function publicFallback(pb, picture, thumb) {
  return event => {
    const img = event.currentTarget
    const failed = img.currentSrc || img.src
    if (!failed.startsWith('https://api.prismvisuals.hu/prism-preview/')) return
    const size = thumb || (failed.includes('/1200x0/') ? '1200x0' : '600x0')
    img.removeAttribute('srcset')
    img.src = previewUrl(pb, picture, size, undefined, false)
  }
}

export function gridPreview(pb, picture, token) {
  const small = previewUrl(pb, picture, '600x0', token)
  const large = previewUrl(pb, picture, '1200x0', token)
  return {
    srcSet: `${small} 600w, ${large} 1200w`,
    sizes: '(min-width: 1280px) 20vw, (min-width: 1024px) 25vw, (min-width: 640px) 33vw, 50vw',
    src: small,
    decoding: 'async',
  }
}

// Sequential HEAD requests trigger PocketBase thumbnail generation without
// downloading the bodies or competing with all ten upload slots.
export async function preparePreviews(pb, pictures, getToken, signal, progress) {
  const sizes = ['600x0', '1200x0', '200x200', '600x800', '2048x0']
  let done = 0
  let failed = 0
  const total = pictures.length * sizes.length
  for (const thumb of sizes) {
    for (const picture of pictures) {
      if (signal.aborted) return
      const token = getToken()
      if (!token) throw new Error('Missing admin file token')
      try {
        const url = previewUrl(pb, picture, thumb, token)
        const response = await fetch(url, {
          method: 'HEAD', cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer',
          signal: AbortSignal.any([signal, AbortSignal.timeout(45000)]),
        })
        const disposition = response.headers.get('content-disposition')
        if (!response.ok || !response.headers.get('content-type')?.startsWith('image/') ||
            (disposition && !disposition.includes(thumb + '_'))) failed++
      } catch {
        if (signal.aborted) return
        failed++
      }
      progress({ done: ++done, failed, total })
    }
  }
}
