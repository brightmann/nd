// Wrapper around the blog Worker so the GitHub Pages site (https://brightmann.github.io)
// can call it from the browser: CORS for that one origin, and a bearer token
// (the same signed session value as the cookie) instead of a cross-site cookie.
import worker from './index.js'

const ALLOWED_ORIGIN = 'https://brightmann.github.io'

export default {
  async fetch(request, env, ctx) {
    const fromPages = request.headers.get('origin') === ALLOWED_ORIGIN
    const cors = {
      'access-control-allow-origin': ALLOWED_ORIGIN,
      'access-control-allow-headers': 'authorization, content-type',
      'access-control-allow-methods': 'GET, POST, OPTIONS',
      'access-control-max-age': '86400',
      vary: 'Origin'
    }
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: fromPages ? cors : {} })
    }

    let req = request
    const auth = request.headers.get('authorization') || ''
    if (fromPages && auth.startsWith('Bearer ')) {
      const headers = new Headers(request.headers)
      headers.set('cookie', 'blog=' + auth.slice(7))
      headers.delete('authorization')
      req = new Request(request, { headers })
    }

    let res = await worker.fetch(req, env, ctx)

    const path = new URL(request.url).pathname.replace(/\/+$/, '')
    if (fromPages && request.method === 'POST' && path === '/api/v1/session' && res.ok) {
      const m = /blog=([^;]+)/.exec(res.headers.get('set-cookie') || '')
      const data = await res.json()
      res = new Response(JSON.stringify({ ...data, token: m ? m[1] : null }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })
    }

    if (fromPages) {
      res = new Response(res.body, res)
      for (const [k, v] of Object.entries(cors)) res.headers.set(k, v)
    }
    return res
  }
}
