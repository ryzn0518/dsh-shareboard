const app = document.querySelector('#app')
const notice = document.querySelector('#notice')
const language = localStorage.getItem('language') || (navigator.language.startsWith('zh') ? 'zh' : 'en')
document.documentElement.lang = language
const t = (zh, en) => (language === 'zh' ? zh : en)
const date = (value) => new Date(value).toLocaleString(language, { dateStyle: 'medium', timeStyle: 'short' })
const pageLink = (id) => `${location.origin}/p/${id}`
const code = new URLSearchParams(location.hash.slice(1)).get('join')
if (code) history.replaceState(null, '', location.pathname)
// A reader may first open the regular link, then paste an invite for that very page.
window.addEventListener('hashchange', () => {
  if (new URLSearchParams(location.hash.slice(1)).has('join')) location.reload()
})
const path = location.pathname.split('/')
let timer
let identity
let dirty = false
let data
let pages
let tab = new URLSearchParams(location.search).get('tab') === 'sharing' ? 'sharing' : 'preview'
let busy = false

function el(tag, props, ...children) {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(props || {})) {
    if (key.startsWith('aria-') || key === 'sandbox') node.setAttribute(key, value)
    else node[key] = value
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false))
  return node
}

const div = (cls, ...xs) => el('div', { className: cls }, ...xs)
const note = (text) => el('p', { className: 'note' }, text)
const heading = (title, sub) => div('section-title', el('h2', {}, title), sub && note(sub))
const button = (text, fn, cls = '', props = {}) =>
  el(
    'button',
    {
      type: 'button',
      className: cls,
      onclick: (e) => task(() => fn(e)),
      ...props,
    },
    text,
  )
const link = (text, href, cls = '') => el('a', { href, className: cls }, text)
const field = (title, control) => el('label', { className: 'field' }, el('span', {}, title), control)

function message(text, error = false) {
  clearTimeout(timer)
  notice.textContent = text
  notice.hidden = false
  notice.className = error ? 'problem' : ''
  timer = setTimeout(
    () => {
      notice.hidden = true
    },
    error ? 8000 : 3600,
  )
}

async function task(fn) {
  if (busy) return
  busy = true
  try {
    await fn()
  } catch (e) {
    const modal = document.querySelector('dialog[open] .error')
    if (modal) modal.textContent = e.message
    else message(e.message, true)
  } finally {
    busy = false
  }
}

async function api(route, body) {
  const res = await fetch(
    `/api/${route}`,
    body === undefined
      ? {}
      : {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
  )
  const result = await res.json()
  if (!res.ok) {
    const error = new Error(
      res.status === 409
        ? `${t('内容或权限已变化，请刷新后重新核对。', 'Something changed. Refresh and review before continuing.')} ${result.error}`
        : result.error,
    )
    error.status = res.status
    throw error
  }
  return result
}

function dialog(title, ...children) {
  const dlg = el(
    'dialog',
    { 'aria-label': title },
    div(
      'row apart',
      el('h2', {}, title),
      button('×', () => dlg.close(), 'close', { 'aria-label': t('关闭', 'Close') }),
    ),
    ...children,
    div('error'),
  )
  dlg.onclose = () => dlg.remove()
  document.body.append(dlg)
  dlg.showModal()
  return dlg
}

async function copy(text, label) {
  try {
    await navigator.clipboard.writeText(text)
    message(label)
    const modal = document.querySelector('dialog[open] .error')
    if (modal) modal.textContent = label
  } catch {
    const input = el('input', { readOnly: true, value: text })
    dialog(t('请手动复制', 'Copy manually'), input)
    input.select()
  }
}

function frame(id, version, mode) {
  return el('iframe', {
    title: t('网页内容', 'Page content'),
    sandbox: 'allow-scripts',
    referrerPolicy: 'no-referrer',
    src: `/embed/${mode}/${id}/${version}`,
  })
}

async function logout() {
  if (dirty && !confirm(t('放弃未保存的修改？', 'Discard unsaved changes?'))) return
  await api('logout', {})
  dirty = false
  location.assign('/')
}

function header(extra) {
  const brand = div('brand', div('symbol'), 'Shareboard')
  return el(
    'header',
    { className: 'top' },
    identity?.owner ? el('a', { href: '/' }, brand) : brand,
    extra,
    div(
      'row account',
      identity?.person &&
        el('span', {}, identity.owner ? t('发布者', 'Publisher') : identity.person.nickname),
      button(
        t('English', '中文'),
        () => {
          localStorage.setItem('language', language === 'zh' ? 'en' : 'zh')
          if (code) location.hash = `join=${code}`
          location.reload()
        },
        'quiet',
      ),
      identity?.person && button(t('退出', 'Sign out'), logout, 'quiet'),
    ),
  )
}

function screen(title, body, ...actions) {
  app.replaceChildren(
    header(),
    el('main', { className: 'focus' }, el('h1', {}, title), note(body), ...actions),
  )
}

function signIn() {
  screen(
    t('这是一份团队网页', 'This page belongs to a team'),
    t(
      '首次访问，请向发布者索取一次性邀请链接，在同一个浏览器里打开。已登录的成员可直接使用固定链接。',
      'Open a one-time invitation from the publisher in this browser. After signing in, return using the regular page link.',
    ),
    el(
      'details',
      {},
      el('summary', {}, t('我是发布者', 'I run this server')),
      note(
        t(
          '在服务器的私有终端运行以下命令，在浏览器打开显示的网址。',
          'Run this in a private terminal on the server and open the URL it prints.',
        ),
      ),
      el('code', {}, 'dsh plugin --profile web exec dsh-shareboard login'),
    ),
  )
}

function confirmJoin() {
  screen(
    t('登录 Shareboard', 'Sign in to Shareboard'),
    t(
      '这是一次性登录链接。请确认来自你信任的发布者，登录后不要转发。',
      'Use this one-time link only if you trust its sender. Do not forward it.',
    ),
    button(
      t('继续登录', 'Continue'),
      async () => {
        await api('join', { code })
        location.replace(location.pathname)
      },
      'primary',
    ),
  )
}

async function reader(id) {
  let previous = 0
  let lastStatus = ''
  let checking = false
  let interval
  async function update() {
    if (checking || document.hidden) return
    checking = true
    try {
      const result = await api(`view/${id}`)
      if (result.status !== 'open' && lastStatus === result.status) return
      lastStatus = result.status
      if (result.status === 'open') {
        if (previous === result.version) return
        previous = result.version
        document.title = `${result.title} · Shareboard`
        app.replaceChildren(
          header(div('crumb', result.title, el('small', {}, `v${result.version}`))),
          el('main', { className: 'viewer' }, frame(id, result.version, 'live')),
        )
      } else {
        previous = 0
        document.title = 'Shareboard'
        if (result.status === 'pending') {
          screen(
            t('已提交查看申请', 'Request sent'),
            t(
              '发布者批准后，这里会自动打开网页。',
              'The page will open here when the publisher grants access.',
            ),
          )
        } else if (result.status === 'declined') {
          screen(
            t('查看申请未获批准', 'Request declined'),
            t('请先向发布者核实查看范围。', 'Check with the publisher before requesting again.'),
            button(t('再次申请', 'Request again'), async () => {
              await api('request', { id })
              await update()
            }),
          )
        } else {
          screen(
            t('需要查看权限', 'Access required'),
            t(
              '你已加入团队，但这张网页还没有对你开放。',
              'You belong to this team. Ask the publisher for access to this page.',
            ),
            button(
              t('申请查看', 'Request access'),
              async () => {
                await api('request', { id })
                await update()
              },
              'primary',
            ),
          )
        }
      }
    } catch (error) {
      lastStatus = ''
      previous = 0
      document.title = 'Shareboard'
      if (error.status === 401) {
        clearInterval(interval)
        identity = null
        signIn()
      } else
        screen(
          t('网页暂不可用', 'Page unavailable'),
          t('网页可能已下线，或服务暂时无法连接。', 'The page may be offline or the server unreachable.'),
          button(t('重新加载', 'Retry'), update),
        )
    } finally {
      checking = false
    }
  }
  await update()
  interval = setInterval(update, 8000)
  document.addEventListener('visibilitychange', update)
}

function scope(page) {
  return page.sharing === 'team'
    ? t('全体团队成员', 'All team members')
    : t('仅指定成员', 'Invited people only')
}

function lifecycle(p) {
  if (!p.live) return t('未发布', 'Unpublished')
  return p.head === p.live
    ? `${t('已发布', 'Published')} v${p.live}`
    : `${t('线上', 'Live')} v${p.live} · ${t('草稿', 'Draft')} v${p.head}`
}

function navigation() {
  const list = el('nav', { 'aria-label': t('我的网页', 'My pages') })
  const search = el('input', {
    type: 'search',
    placeholder: t('搜索网页', 'Search pages'),
    'aria-label': t('搜索网页', 'Search pages'),
  })
  function show() {
    const filtered = pages.filter((p) => p.title.toLowerCase().includes(search.value.toLowerCase()))
    list.replaceChildren(
      ...filtered.map((p) =>
        el(
          'a',
          { href: `/manage/${p.id}`, className: `item${data?.id === p.id ? ' current' : ''}` },
          div(
            'row apart',
            el('strong', {}, p.title),
            p.pending > 0 && el('b', { className: 'count' }, String(p.pending)),
          ),
          el('small', {}, lifecycle(p)),
        ),
      ),
    )
    if (!filtered.length)
      list.append(note(search.value ? t('未找到网页', 'No matches') : t('还没有网页', 'No pages yet')))
  }
  search.oninput = show
  show()
  const updates = button('', () => openUpdates(updates.dataset.review), 'update-link', {
    id: 'updates',
    hidden: true,
  })
  updateBanner(updates, pages, false)
  return el(
    'aside',
    {},
    div(
      'row apart',
      el('h2', {}, t('我的网页', 'My pages')),
      button(t('＋ 新建', '＋ New'), newPage, 'quiet accent'),
    ),
    pages.length > 5 && search,
    list,
    updates,
    div(
      'foot',
      note(
        t(
          '在 DSH 对话里说「用 Shareboard 做一个看板」。',
          'In DSH, ask “Build a dashboard with Shareboard.”',
        ),
      ),
      button(t('刷新列表', 'Refresh pages'), refresh, 'quiet'),
    ),
  )
}

function updateBanner(button, next, changed) {
  const count = next.reduce((n, p) => n + p.pending, 0)
  const review = next.find((p) => p.pending && (changed || tab !== 'sharing' || p.id !== data?.id))
  button.hidden = !review && !changed
  button.dataset.review = review?.id || ''
  button.textContent = review
    ? `${t('查看申请', 'Review requests')} (${count})`
    : t('有新修改，点击刷新', 'Changes available · Refresh')
}

function openUpdates(page) {
  if (!page) return refresh()
  if (page === data?.id) return setTab('sharing')
  location.assign(`/manage/${page}?tab=sharing`)
}

async function save(input) {
  const saved = await api('draft', input)
  dirty = false
  location.assign(`/manage/${saved.id}`)
}

function upload(onFile) {
  const picker = el('input', { type: 'file', accept: '.html,.htm,text/html' })
  picker.onchange = () =>
    task(async () => {
      const file = picker.files[0]
      if (!file) return
      if (!/\.html?$/i.test(file.name) || file.size > 10485760)
        throw Error(t('请选择 10 MiB 内的 HTML 文件', 'Choose an HTML file up to 10 MiB.'))
      const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
      onFile(text, file.name.replace(/\.html?$/i, ''))
    })
  return field(t('导入 HTML 文件', 'Import an HTML file'), picker)
}

function newPage() {
  const title = el('input', { maxLength: 100, placeholder: t('例如，产品周报', 'e.g. Weekly review') })
  const area = el('textarea', { className: 'paste', spellcheck: false, placeholder: '<!doctype html>…' })
  dialog(
    t('新建网页', 'New page'),
    upload((html, name) => {
      area.value = html
      title.value ||= name
    }),
    field(t('网页名称', 'Page title'), title),
    field(t('或粘贴 HTML 源码', 'Or paste HTML'), area),
    note(
      t(
        '只使用自包含的 HTML。外部脚本、字体和网络请求会受到限制。',
        'Use self-contained HTML. External scripts, fonts and network requests are restricted.',
      ),
    ),
    div(
      'row end',
      button(t('保存为草稿', 'Save draft'), () => save({ title: title.value, html: area.value }), 'primary'),
    ),
  )
}

function welcome() {
  return el(
    'section',
    { className: 'welcome' },
    el('small', {}, t('开始使用', 'GET STARTED')),
    el('h1', {}, t('创建第一张团队看板', 'Create a team dashboard')),
    note(
      t(
        '在 DSH 里描述你想看的内容，或直接导入 HTML。预览满意后再发布给同事。',
        'Ask DSH for an interactive page or bring a local HTML file. Review a private draft before publishing.',
      ),
    ),
    div(
      'row wrap',
      button(t('试用示例看板', 'Try the sample'), () => save({ example: true }), 'primary'),
      button(t('导入 HTML', 'Import HTML'), newPage),
    ),
    el('h2', {}, t('也可以在 DSH 里试试', 'Try this in DeepSeek Harness')),
    el(
      'blockquote',
      {},
      t(
        '用 Shareboard 生成一张带月份筛选的订单看板。先用示例数据，保存草稿。',
        'Use Shareboard to make an orders dashboard with a month filter and sample data. Save a draft.',
      ),
    ),
  )
}

async function change(action, input = {}) {
  const result = await api('control', { id: data.id, revision: data.revision, action, ...input })
  data = result.page
  pages = await api('pages')
  draw()
  return result
}

async function setTab(name) {
  if (dirty && !confirm(t('放弃未保存的修改？', 'Discard unsaved changes?'))) return
  dirty = false
  tab = name
  await refresh()
}

async function refresh() {
  if (dirty && !confirm(t('放弃未保存的修改？', 'Discard unsaved changes?'))) return
  dirty = false
  pages = await api('pages')
  const current = location.pathname.split('/')
  const target = current[1] === 'manage' ? current[2] : pages[0]?.id
  data = target ? await api(`page/${target}`) : undefined
  if (data) history.replaceState(null, '', `/manage/${data.id}${tab === 'sharing' ? '?tab=sharing' : ''}`)
  draw()
}

function publish() {
  const { head, title, members } = data
  const count = members.filter(
    (m) => m.rule === 'view' || (data.sharing === 'team' && m.rule !== 'block'),
  ).length
  const dlg = dialog(
    `${t('发布版本', 'Publish version')} v${head}`,
    el('strong', {}, title),
    note(`${scope(data)} · ${count}${t(' 位读者', ' readers')}`),
    note(
      t(
        '读者可获取整个 HTML，包括未显示的数据。请确认没有密钥、个人信息或其他不应分享的内容。',
        'Readers can access the complete HTML, including hidden data. Remove secrets and anything that should stay private.',
      ),
    ),
    count === 0 &&
      note(
        t(
          '尚未添加读者。发布后可在分享设置中邀请同事。',
          'No readers yet. Invite someone in Sharing after publishing.',
        ),
      ),
    div(
      'row end',
      button(t('返回', 'Back'), () => dlg.close()),
      button(
        t('确认发布', 'Confirm publish'),
        async () => {
          await change('publish', { version: head })
          dlg.close()
          message(t('已发布，链接保持不变。', 'Published. The page URL stays the same.'))
        },
        'primary',
      ),
    ),
  )
}

async function editor() {
  const { id, head } = data
  const box = div('editor')
  const source = await api(`source/${id}/${head}`)
  const title = el('input', { value: source.title, maxLength: 100 })
  const area = el('textarea', { className: 'source', value: source.html, spellcheck: false })
  title.oninput = area.oninput = () => {
    dirty = true
    const publishBtn = document.querySelector('#publish')
    if (publishBtn) publishBtn.disabled = true
  }
  box.append(
    div(
      'row wrap',
      field(t('名称', 'Title'), title),
      upload((html) => {
        area.value = html
        area.oninput()
      }),
    ),
    field(t('HTML 源码', 'HTML source'), area),
    div(
      'row apart wrap',
      note(
        t('保存会新增草稿，不会修改已发布的网页。', 'Saving creates a draft. The live page stays as it is.'),
      ),
      button(
        t('保存新版本', 'Save new version'),
        () => save({ id, base: head, title: title.value, html: area.value }),
        'primary',
      ),
    ),
  )
  return box
}

function histories() {
  return div(
    'inner',
    heading(
      t('历史版本', 'Version history'),
      t(
        '恢复会创建新草稿，发布前原链接保持不变。',
        'Restoring creates a draft and keeps the live version intact.',
      ),
    ),
    data.versions.map((v) =>
      div(
        'row line apart wrap',
        div(
          'label',
          el('strong', {}, `v${v.number} · ${v.title}`),
          el(
            'small',
            {},
            date(v.created),
            v.number === data.live && t(' · 已发布', ' · Live'),
            v.number === data.head && t(' · 最新', ' · Latest'),
          ),
        ),
        div(
          'row',
          button(t('预览', 'Preview'), () => {
            const dlg = dialog(`v${v.number} · ${v.title}`, frame(data.id, v.number, 'preview'))
            dlg.classList.add('wide')
          }),
          v.number !== data.head &&
            button(t('恢复为草稿', 'Restore draft'), async () => {
              if (confirm(t('将这个版本保存为新草稿？', 'Save this version as a new draft?'))) {
                await save({ id: data.id, base: data.head, restore: v.number })
              }
            }),
        ),
      ),
    ),
  )
}

function ticketLink(result, name) {
  const value = `${data.live ? pageLink(data.id) : `${location.origin}/`}#join=${result.ticket}`
  const input = el('input', { readOnly: true, value, onclick: (e) => e.target.select() })
  dialog(
    t('邀请链接 · ', 'Invitation for ') + name,
    note(
      t(
        '私下发给本人，15 分钟内仅能登录一次。每个成员可以查看全体团队成员可见的网页。登录后请另存网页的固定链接。',
        'Send privately. One sign-in within 15 minutes. Members can also view team-wide pages. Bookmark the regular page link after signing in.',
      ),
    ),
    field(t('一次性登录链接', 'One-time sign-in link'), input),
    div(
      'row end',
      button(
        t('复制邀请', 'Copy invitation'),
        () => copy(value, t('邀请已复制', 'Invitation copied')),
        'primary',
      ),
    ),
  )
}

function memberRow(m) {
  const select = el(
    'select',
    { 'aria-label': t('权限 · ', 'Permission for ') + m.nickname },
    ...[
      ['inherit', t('跟随链接权限', 'Use page setting')],
      ['view', t('允许查看', 'Allow access')],
      ['block', t('禁止访问', 'Block access')],
    ].map(([value, text]) => el('option', { value, selected: m.rule === value }, text)),
  )
  select.onchange = () => {
    const rule = select.value
    select.value = m.rule
    task(async () => {
      if (!confirm(t('确认立即更改这个成员的网页权限？', 'Change access to this page now?'))) return
      await change('rule', { person: m.id, rule })
      message(t('权限已更改', 'Permission updated'))
    })
  }
  return div(
    'row line apart wrap',
    el('strong', {}, m.nickname),
    div(
      'row wrap',
      select,
      button(
        t('重新邀请', 'New sign-in link'),
        async () => {
          if (
            confirm(
              t(
                '给现有成员生成新的登录链接？已登录设备不会退出。',
                'Create a new login link? Existing sessions remain signed in.',
              ),
            )
          ) {
            ticketLink(await change('reissue', { person: m.id }), m.nickname)
          }
        },
        'quiet',
      ),
      button(
        t('移出团队', 'Remove from team'),
        async () => {
          if (
            confirm(
              t(
                '这会清除该成员在所有网页的权限，并退出所有设备，确定吗？',
                'Remove this member from every page and sign them out everywhere?',
              ),
            )
          ) {
            await change('remove', { person: m.id })
          }
        },
        'quiet danger',
      ),
    ),
  )
}

function sharing() {
  const team = data.sharing === 'team'
  const requests = data.members.filter((m) => m.request)
  const nickname = el('input', {
    placeholder: t('成员名称', 'Member name'),
    maxLength: 48,
    'aria-label': t('成员名称', 'Member name'),
  })
  const audience = el(
    'select',
    { 'aria-label': t('链接权限', 'Link access') },
    el('option', { value: 'restricted', selected: !team }, t('仅指定成员', 'Invited people only')),
    el('option', { value: 'team', selected: team }, t('全体团队成员', 'All team members')),
  )
  audience.onchange = () => {
    const sharing = audience.value
    audience.value = data.sharing
    task(async () => {
      const question =
        sharing === 'team'
          ? t(
              '所有已加入和将来加入的团队成员都可查看，被禁止的成员除外。确定吗？',
              'Open to current and future team members except blocked readers?',
            )
          : t(
              '改为仅指定成员？单独授予的权限会保留。',
              'Restrict the link? Individual permissions stay in place.',
            )
      if (confirm(question)) await change('scope', { sharing })
    })
  }
  return div(
    'inner',
    requests.length > 0 &&
      div(
        'section',
        heading(t('查看申请', 'Access requests')),
        requests.map((m) =>
          div(
            'row line apart wrap',
            el('strong', {}, m.nickname),
            div(
              'row',
              button(t('拒绝', 'Decline'), () =>
                change('review', { person: m.id, request: m.request, approve: false }),
              ),
              button(
                t('允许查看', 'Approve'),
                async () => {
                  if (
                    confirm(
                      t(
                        '授予此人持续查看权？若此人被禁止访问，这将解除限制。',
                        'Give this member lasting access? This also lifts any block.',
                      ),
                    )
                  ) {
                    await change('review', { person: m.id, request: m.request, approve: true })
                  }
                },
                'primary',
              ),
            ),
          ),
        ),
      ),
    div(
      'section',
      div(
        'row apart wrap',
        heading(
          t('链接权限', 'Link access'),
          t(
            '复制固定链接不会改变权限，读者需要先登录。',
            'Copying a link does not grant access. Readers must sign in.',
          ),
        ),
        audience,
      ),
      data.live &&
        div(
          'row url',
          el('input', { readOnly: true, value: pageLink(data.id), 'aria-label': t('固定链接', 'Page URL') }),
          button(t('复制链接', 'Copy link'), copyPage),
        ),
      !data.live && note(t('发布后可复制固定链接。', 'Publish to get the permanent page link.')),
    ),
    div(
      'section',
      heading(
        t('团队成员', 'Team members'),
        t(
          '邀请后可查看本页和所有全团队网页。请将一次性登录链接私下发给本人。',
          'An invitation grants access to this page and all team-wide pages. Send each sign-in link privately.',
        ),
      ),
      div(
        'row url',
        nickname,
        button(
          t('邀请成员', 'Invite member'),
          async () => {
            const name = nickname.value.trim()
            if (!name) {
              nickname.focus()
              return
            }
            if (
              !confirm(
                t(
                  '邀请此人加入团队，并授权查看本页和全团队网页？',
                  'Invite this reader to this page and all team-wide pages?',
                ),
              )
            )
              return
            ticketLink(await change('invite', { nickname: name }), name)
          },
          'primary',
        ),
      ),
      data.members.map(memberRow),
    ),
    data.live &&
      div(
        'row apart wrap',
        heading(
          t('下线网页', 'Unpublish'),
          t(
            '读者将无法打开链接。再次发布仍用原网址。',
            'Readers lose access until you publish again at the same URL.',
          ),
        ),
        button(
          t('下线', 'Unpublish'),
          async () => {
            if (confirm(t('立即下线网页并清除待处理申请？', 'Unpublish and clear pending requests now?')))
              await change('unpublish')
          },
          'danger',
        ),
      ),
  )
}

function copyPage() {
  return copy(pageLink(data.id), t('已复制链接，查看权限未改变。', 'Link copied. Access is unchanged.'))
}

function draw() {
  const main = el('main', { className: 'workspace' })
  app.replaceChildren(header(), div('layout', navigation(), main))
  if (!data) {
    main.append(welcome())
    return
  }
  const id = data.id
  const pending = data.members.filter((m) => m.request).length
  const tabs = [
    ['preview', t('预览', 'Preview')],
    ['source', t('编辑', 'Edit')],
    ['history', t('版本', 'Versions')],
    ['sharing', t('分享设置', 'Sharing') + (pending ? ` (${pending})` : '')],
  ]
  document.title = `${data.title} · Shareboard`
  main.append(
    div(
      'row apart title-row wrap',
      div('label', el('h1', {}, data.title), el('small', {}, lifecycle(data), ' · ', scope(data))),
      div(
        'row wrap controls',
        data.live &&
          el(
            'a',
            { href: pageLink(id), className: 'button', target: '_blank', rel: 'noopener' },
            t('打开网页 ↗', 'Open page ↗'),
          ),
        data.live && button(t('复制链接', 'Copy link'), copyPage),
        data.head !== data.live &&
          button(`${t('发布', 'Publish')} v${data.head}`, publish, 'primary', {
            disabled: dirty,
            id: 'publish',
          }),
        data.head === data.live &&
          tab !== 'sharing' &&
          button(t('分享', 'Share'), () => setTab('sharing'), 'primary'),
      ),
    ),
    div(
      'row apart tabs',
      div(
        'row',
        tabs.map(([id, label]) =>
          button(label, () => setTab(id), tab === id ? 'active' : '', {
            'aria-current': tab === id ? 'page' : 'false',
          }),
        ),
      ),
      tab === 'preview' && el('small', {}, `${t('版本 ', 'Version ')}v${data.head}`),
    ),
  )
  if (tab === 'preview') main.append(div('preview', frame(id, data.head, 'preview')))
  if (tab === 'sharing') main.append(sharing())
  if (tab === 'history') main.append(histories())
  if (tab === 'source')
    editor()
      .then((box) => main.append(box))
      .catch((err) => message(err.message, true))
}

// Surface changes from DSH and reader requests without replacing unsaved editor contents.
async function discoverUpdates() {
  const link = document.querySelector('#updates')
  if (!link || document.hidden || busy) return
  try {
    const next = await api('pages')
    updateBanner(link, next, JSON.stringify(next) !== JSON.stringify(pages))
  } catch {
    /* The next foreground check will retry. */
  }
}

async function start() {
  app.ariaBusy = 'false'
  if (code) return confirmJoin()
  identity = await api('me')
  if (!identity.person) return signIn()
  if (path[1] === 'p') return reader(path[2])
  if (!identity.owner) {
    screen(
      t('你已登录', 'Signed in'),
      t('现在可以打开发布者发来的网页链接。', 'You can now open a page link from the publisher.'),
    )
    return
  }
  await refresh()
  window.addEventListener('focus', discoverUpdates)
  setInterval(discoverUpdates, 12000)
}

window.addEventListener('beforeunload', (event) => {
  if (dirty) {
    event.preventDefault()
    event.returnValue = true
  }
})
start().catch((err) =>
  screen(
    t('暂时无法打开', 'Cannot open Shareboard'),
    err.message,
    link(t('返回主页', 'Home'), '/', 'button'),
  ),
)
