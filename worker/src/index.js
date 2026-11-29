import { neon } from '@neondatabase/serverless'
import { marked } from 'marked'
import mdCss from 'github-markdown-css/github-markdown.css'

const PER_PAGE = 5
const enc = new TextEncoder()

const css = `
html,body{padding:0;margin:0;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,Oxygen,Ubuntu,Cantarell,Fira Sans,Droid Sans,Helvetica Neue,sans-serif}
*{margin:0;padding:0;box-sizing:border-box}
a{text-decoration:none;color:#00adb5;border-bottom:1px solid}
a,input,button,textarea{font:inherit}
h1{margin:8px 0}p{margin:4px 0}
.cover{height:100vh;display:flex;align-items:center;justify-content:center;flex-direction:column}
.cover img{width:120px;height:120px;border-radius:50%}
.posts{max-width:800px;margin:0 auto;padding:16px}
.posts>header{display:flex;align-items:center}
.posts>header>h1{margin:0;margin-right:auto}
.onePost{border-bottom:1px solid #ddd;padding:8px 0}
.onePost>a{border-bottom:none;color:#000}
.onePost>a:hover{color:#00adb5}
.pager{margin-top:10px;padding:10px 0}
.pager span,.pager a{margin-right:10px}
.pager a{padding:8px;border:1px solid #eee;color:#222}
.wrapper{max-width:800px;margin:16px auto;padding:0 16px}
.wrapper h1{padding-bottom:16px;border-bottom:1px solid #666}
.form-wrapper{padding:16px;max-width:800px}
.field{margin:8px 0}
.label{display:flex;line-height:32px}
.label input{height:32px}
.label>.label-text{white-space:nowrap;margin-right:1em}
.label>.control{width:100%}
.field-content textarea{height:20em;resize:none}
.err{color:#c00;min-height:1em}
`

const page = (body, title = 'next js') =>
  new Response(
    `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(
      title
    )}</title><style>${mdCss}</style><style>${css}</style></head><body>${body}</body></html>`,
    { headers: { 'content-type': 'text/html; charset=utf-8' } }
  )

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', ...headers }
  })

// ---- crypto helpers -------------------------------------------------------
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)))
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
const b64url = (s) => s.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

async function hmac(secret, data) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return b64url(b64(await crypto.subtle.sign('HMAC', key, enc.encode(data))))
}

async function hashPassword(password, saltB64) {
  const salt = saltB64 ? unb64(saltB64) : crypto.getRandomValues(new Uint8Array(16))
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' }, key, 256)
  return `pbkdf2$${b64(salt)}$${b64(bits)}`
}

async function checkPassword(password, digest) {
  const parts = String(digest).split('$')
  if (parts[0] !== 'pbkdf2') return false
  return (await hashPassword(password, parts[1])) === digest
}

async function makeSession(env, user) {
  const payload = b64url(btoa(unescape(encodeURIComponent(JSON.stringify({ id: user.id, username: user.username, exp: Date.now() + 14 * 864e5 })))))
  return `${payload}.${await hmac(env.SECRET, payload)}`
}

async function readSession(env, request) {
  const m = /(?:^|;\s*)blog=([^;]+)/.exec(request.headers.get('cookie') || '')
  if (!m || !env.SECRET) return null
  const [payload, sig] = m[1].split('.')
  if (!payload || !sig || (await hmac(env.SECRET, payload)) !== sig) return null
  try {
    const p = payload.replace(/-/g, '+').replace(/_/g, '/')
    const data = JSON.parse(decodeURIComponent(escape(atob(p + '='.repeat((4 - (p.length % 4)) % 4)))))
    return data.exp > Date.now() ? { id: data.id, username: data.username } : null
  } catch (e) {
    return null
  }
}

const cookie = (value, maxAge) => `blog=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`

// ---- form page helper -----------------------------------------------------
function formPage({ title, fields, button, action, onDone, extra = '' }) {
  const rows = fields
    .map(
      (f) =>
        `<div class="field field-${f.key}"><label class="label"><span class="label-text">${f.label}</span>` +
        (f.type === 'textarea'
          ? `<textarea class="control" name="${f.key}"></textarea>`
          : `<input class="control" type="${f.type}" name="${f.key}">`) +
        `</label><p class="err" data-err="${f.key}"></p></div>`
    )
    .join('')
  return page(
    `${extra}<div class="form-wrapper"><form id="f">${rows}<div><button type="submit">${button}</button></div></form></div>
<script>
document.getElementById('f').addEventListener('submit',async function(e){
  e.preventDefault();
  var data={};new FormData(e.target).forEach(function(v,k){data[k]=v});
  document.querySelectorAll('[data-err]').forEach(function(p){p.textContent=''});
  var r=await fetch(${JSON.stringify(action)},{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)});
  var body=await r.json().catch(function(){return null});
  if(r.status===422&&body&&typeof body==='object'){
    Object.keys(body).forEach(function(k){var p=document.querySelector('[data-err="'+k+'"]');if(p)p.textContent=[].concat(body[k]).join(',')});
  }else if(r.status===401){
    alert(body);location.href='/sign_in?redirect='+encodeURIComponent(location.pathname);
  }else if(r.ok){${onDone}}
  else{alert('出错了 ('+r.status+')')}
});
</script>`,
    title
  )
}

// ---- pages ----------------------------------------------------------------
function pager(page, totalPage) {
  if (totalPage < 1) return ''
  const set = new Set([1, totalPage])
  for (let i = page - 2; i <= page + 2; i++) set.add(i)
  const pages = [...set].filter((p) => p >= 1 && p <= totalPage).sort((a, b) => a - b)
  const out = []
  let prev = 0
  for (const p of pages) {
    if (prev && p - prev > 1) out.push('<span>...</span>')
    out.push(`<a href="/posts/page/${p}">${p}</a>`)
    prev = p
  }
  return `<div class="pager">${page > 1 ? `<a href="/posts/page/${page - 1}">上一页</a>` : ''}${out.join('')}${
    page < totalPage ? `<a href="/posts/page/${page + 1}">下一页</a>` : ''
  }</div>`
}

async function handle(request, env) {
  const url = new URL(request.url)
  const path = url.pathname.replace(/\/+$/, '') || '/'
  const sql = neon(env.DATABASE_URL)
  const user = await readSession(env, request)

  if (request.method === 'GET') {
    if (path === '/') {
      return page(`<div class="cover"><img src="/logo.png"><h1>刘圳槟的个人博客</h1><p>我是一个爱学习的人</p><p><a href="/posts">文章列表</a></p></div>`)
    }
    const pm = /^\/posts\/page\/(\d+)$/.exec(path)
    if (path === '/posts' || pm) {
      const qp = parseInt(url.searchParams.get('page'), 10)
      if (!pm && qp > 1) return Response.redirect(`${url.origin}/posts/page/${qp}`, 301)
      const p = Math.max(1, (pm && Number(pm[1])) || qp || 1)
      const [{ count }] = await sql`SELECT count(*)::int AS count FROM posts`
      const rows = await sql`SELECT id, title FROM posts ORDER BY "createdAt" DESC, id DESC LIMIT ${PER_PAGE} OFFSET ${PER_PAGE * (p - 1)}`
      const totalPage = Math.ceil(count / PER_PAGE)
      return page(
        `<div class="posts"><header><h1>文章列表 ${count}</h1>${user ? '<a href="/posts/new">新增文章</a>' : ''}</header>` +
          rows.map((r) => `<div class="onePost"><a href="/posts/${r.id}">${esc(r.title)}</a></div>`).join('') +
          pager(p, totalPage) +
          `</div>`,
        '文章列表'
      )
    }
    if (path === '/posts/new') {
      return formPage({
        title: '新增文章',
        fields: [
          { label: '标题', type: 'text', key: 'title' },
          { label: '内容', type: 'textarea', key: 'content' }
        ],
        button: '提交',
        action: '/api/v1/posts',
        onDone: "alert('提交成功');location.href='/posts'"
      })
    }
    const m = /^\/posts\/(\d+)$/.exec(path)
    if (m) {
      const rows = await sql`SELECT id, title, content FROM posts WHERE id = ${Number(m[1])}`
      if (!rows.length) return new Response('Not found', { status: 404 })
      const post = rows[0]
      return page(
        `<div class="wrapper"><h1>${esc(post.title)}</h1><article class="markdown-body">${marked.parse(post.content)}</article></div>`,
        post.title
      )
    }
    if (path === '/sign_in') {
      return formPage({
        title: '登录',
        fields: [
          { label: '用户名', type: 'text', key: 'username' },
          { label: '密码', type: 'password', key: 'password' }
        ],
        button: '登录',
        action: '/api/v1/session',
        onDone:
          "alert('登陆成功');var r=new URLSearchParams(location.search).get('redirect');location.href=(r&&r.charAt(0)==='/'&&r.charAt(1)!=='/')?r:'/posts'",
        extra: user ? `<div>当前用户为${esc(user.username)}</div>` : ''
      })
    }
    if (path === '/sign_up') {
      if (env.ALLOW_SIGNUP !== 'true') return page('<div class="wrapper"><p>注册已关闭</p></div>', '注册')
      return formPage({
        title: '注册',
        fields: [
          { label: '用户名', type: 'text', key: 'username' },
          { label: '密码', type: 'password', key: 'password' },
          { label: '确认密码', type: 'password', key: 'passwordConfirm' }
        ],
        button: '注册',
        action: '/api/v1/users',
        onDone: "alert('注册成功');location.href='/sign_in'"
      })
    }
    return env.ASSETS ? env.ASSETS.fetch(request) : new Response('Not found', { status: 404 })
  }

  if (request.method === 'POST') {
    let body = {}
    try {
      body = await request.json()
    } catch (e) {}
    if (path === '/api/v1/session') {
      const username = String(body.username || '')
      const password = String(body.password || '')
      const errors = { username: [], password: [] }
      if (username.length < 4) errors.username.push('用户名长度不能少于4位')
      if (!password) errors.password.push('密码不能为空')
      const rows = await sql`SELECT id, username, "passwordDigest" FROM users WHERE username = ${username}`
      const u = rows[0]
      if (!u) errors.username.push('用户名不存在')
      else if (!(await checkPassword(password, u.passwordDigest))) errors.password.push('用户名或密码不正确')
      if (errors.username.length || errors.password.length) return json(errors, 422)
      return json({ id: u.id, username: u.username }, 200, {
        'set-cookie': cookie(await makeSession(env, u), 14 * 86400)
      })
    }
    if (path === '/api/v1/users') {
      if (env.ALLOW_SIGNUP !== 'true') return json({ username: ['注册已关闭'], password: [], passwordConfirm: [] }, 422)
      const username = String(body.username || '')
      const password = String(body.password || '')
      const errors = { username: [], password: [], passwordConfirm: [] }
      if (username.length < 4) errors.username.push('用户名长度不能少于4位')
      if (password.length < 6) errors.password.push('密码长度不能少于6位')
      if (password !== body.passwordConfirm) errors.passwordConfirm.push('密码和确认密码不一致')
      if ((await sql`SELECT 1 FROM users WHERE username = ${username}`).length) errors.username.push('用户名已经存在')
      if (Object.values(errors).some((v) => v.length)) return json(errors, 422)
      await sql`INSERT INTO users (username, "passwordDigest") VALUES (${username}, ${await hashPassword(password)})`
      return json('注册成功')
    }
    if (path === '/api/v1/posts') {
      if (!user) return json('请先登录', 401)
      const title = String(body.title || '').trim()
      const content = String(body.content || '')
      if (!title) return json({ title: ['标题不能为空'], content: [] }, 422)
      const [post] = await sql`INSERT INTO posts (title, content, "authorId") VALUES (${title}, ${content}, ${user.id}) RETURNING id, title, content`
      return json(post)
    }
    if (path === '/api/v1/logout') {
      return json('ok', 200, { 'set-cookie': cookie('', 0) })
    }
  }
  return new Response('Not found', { status: 404 })
}

export default {
  async fetch(request, env) {
    try {
      return await handle(request, env)
    } catch (e) {
      return new Response('Server error: ' + (e && e.message ? e.message : e), { status: 500 })
    }
  }
}
