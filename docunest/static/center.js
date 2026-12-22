import {
  $,
  api,
  sheet,
  toast,
  modal,
  escape as e,
  date,
  roles,
  graph,
} from './shared.js'

const post = (url, data = {}) => api(url, 'POST', data)
const all = (s) => Array.from(document.querySelectorAll(s))
const time = (t) =>
  new Date(t * 1000).toLocaleString('zh-CN', { hour12: false })
const mb = (n) => (n / 1048576).toFixed(1) + ' MB'
const empty = '<p class="muted">暂无记录</p>'
const title = {
  profile: '个人资料',
  security: '账号与安全',
  prefs: '阅读偏好',
  model: 'AI 模型',
  storage: '存储与备份',
  admin: '系统管理',
}
const field = (k, label, v = '', attrs = '') =>
  `<label>${label}<input name="${k}" value="${e(v)}" ${attrs}></label>`
const pass = field(
  'password',
  '当前密码',
  '',
  'type="password" required autocomplete="current-password"',
)
const save = '<button class="primary">保存设置</button>'
const options = (o, v) =>
  Object.entries(o)
    .map(
      ([k, t]) =>
        `<option value="${e(k)}" ${String(v) === k ? 'selected' : ''}>${e(t)}</option>`,
    )
    .join('')
function bind(selector, fn) {
  $(selector).onsubmit = async (ev) => {
    ev.preventDefault()
    const btn = ev.submitter
    if (btn) btn.disabled = true
    try {
      await fn(Object.fromEntries(new FormData(ev.target)), ev.target)
    } finally {
      if (btn) btn.disabled = false
    }
  }
}
function actions(selector, fn) {
  all(selector).forEach(
    (b) =>
      (b.onclick = async (ev) => {
        ev.preventDefault()
        b.disabled = true
        try {
          await fn(b.dataset, b)
        } finally {
          b.disabled = false
        }
      }),
  )
}
let me, hooks
export let currentFolder = null
export function applyPrefs(p = {}) {
  document.documentElement.dataset.theme =
    p.theme === 'system'
      ? matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light'
      : p.theme || 'light'
  document.documentElement.style.fontSize = (p.font || 15) + 'px'
}
async function identity() {
  me = await api('/api/me')
  applyPrefs(me.prefs)
  if (!$('#personal')) return
  $('.user').textContent = me.nick || me.name
  $('.avatar').innerHTML = me.avatar
    ? `<img alt="" src="/api/me/avatar?v=${Date.now()}">`
    : e((me.nick || me.name)[0].toUpperCase())
  $('#manage').hidden = !me.admin
}
async function settings(tab) {
  await identity()
  const tabs = Object.keys(title).filter((k) => k !== 'admin' || me.admin)
  sheet(
    '个人中心',
    `<div class="tabs">${tabs.map((k) => `<button class="${tab === k ? 'active' : ''}" data-tab="${k}">${title[k]}</button>`).join('')}</div><div id="settings" class="stacked"></div>`,
    true,
  )
  actions('[data-tab]', (d) => settings(d.tab))
  const pane = $('#settings')
  if (tab === 'profile') {
    pane.innerHTML = `<form id="profileForm">
      <div class="identityCard">
        <span class="avatar big" id="avatarPreview">${$('.avatar').innerHTML}</span>
        <div class="identityName"><b>${e(me.name)}</b><small>本机登录名 · ${me.admin ? '管理员' : '成员'}</small></div>
        <div class="avatarControls">
          <button type="button" id="pickAvatar"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M3 7h4l2-3h6l2 3h4v13H3z"/><circle cx="12" cy="13" r="4"/></svg>更换头像</button>
          <input type="file" hidden name="avatar" accept="image/png,image/jpeg" aria-label="上传头像">
          <button type="button" class="link" id="resetAvatar" ${me.avatar ? '' : 'hidden'}>移除头像</button>
          <input type="hidden" name="clear" value="">
          <small id="avatarHint" role="status">PNG 或 JPEG，最大 2 MB</small>
        </div>
      </div>
      ${field('nick', '昵称', me.nick, 'maxlength="36" placeholder="默认显示登录名"')}
      <label><span class="bioLabel">个人简介<small id="bioCount"></small></span><textarea name="bio" maxlength="320" rows="3" placeholder="写下你的研究方向或阅读兴趣">${e(me.bio)}</textarea></label>
      <div class="profileFooter"><small>简介仅自己可见，协作时使用登录名 @ 提及。</small>
        <button class="primary">保存设置</button></div></form>`
    const form = $('#profileForm')
    const { avatar, clear, bio } = form.elements
    const preview = $('#avatarPreview')
    const original = preview.innerHTML
    const reset = $('#resetAvatar')
    const hint = $('#avatarHint')
    const help = hint.textContent
    const submit = form.querySelector('.primary')
    bio.oninput = () => {
      form.querySelector('#bioCount').textContent = bio.value.length + ' / 320'
    }
    bio.oninput()
    $('#pickAvatar').onclick = () => avatar.click()
    function revert() {
      avatar.value = ''
      clear.value = ''
      preview.innerHTML = original
      hint.textContent = help
      reset.hidden = !me.avatar
      reset.textContent = '移除头像'
      submit.disabled = false
    }
    reset.onclick = () => {
      if (avatar.files.length || clear.value) return revert()
      clear.value = 'yes'
      preview.textContent = (me.nick || me.name)[0].toUpperCase()
      reset.textContent = '撤销移除'
      hint.textContent = '保存后移除当前头像'
    }
    avatar.onchange = async () => {
      const file = avatar.files[0]
      if (!file) return revert()
      if (
        !['image/png', 'image/jpeg'].includes(file.type) ||
        file.size > 2097152 ||
        !file.size
      ) {
        revert()
        return toast('请选择 2 MB 以内的 PNG 或 JPEG 图片')
      }
      submit.disabled = true
      const img = new Image()
      img.alt = '新头像预览'
      const src = URL.createObjectURL(file)
      img.src = src
      try {
        await img.decode()
        if (avatar.files[0] !== file) return
        clear.value = ''
        preview.replaceChildren(img)
        reset.hidden = false
        reset.textContent = '撤销选择'
        hint.textContent = '预览中 · 保存后生效'
      } catch {
        if (avatar.files[0] === file) {
          revert()
          toast('无法读取图片，请重新选择')
        }
      } finally {
        URL.revokeObjectURL(src)
        if (avatar.files[0] === file) submit.disabled = false
      }
    }
    bind('#profileForm', async (d) => {
      if (d.avatar.size || d.clear) {
        const body = new FormData()
        if (!d.clear) body.set('avatar', d.avatar)
        await post('/api/me/avatar', body)
      }
      await post('/api/me/profile', { nick: d.nick, bio: d.bio })
      await settings(tab)
      toast('个人资料已更新')
    })
  }
  if (tab === 'security') {
    const sessions = await api('/api/devices')
    pane.innerHTML = `<form id="passwordForm"><b>修改密码</b>${pass}
      ${field('new', '新密码', '', 'type="password" required minlength="8" maxlength="256" autocomplete="new-password"')}
      ${field('repeat', '确认新密码', '', 'type="password" required autocomplete="new-password"')}
      <small>修改后将退出其他会话，原恢复码失效。</small><button class="primary">更新密码</button></form>
      <details><summary>一次性恢复码 · ${me.recovery ? '已生成' : '未设置'}</summary>
      <form id="recoveryForm">${pass}<button>生成新恢复码</button><small>新码会使旧码失效，请在离线位置妥善保管。</small></form></details>
      <div class="row"><b>登录会话</b><button data-device="0">退出其他会话</button></div>
      ${sessions.map((s) => `<div class="entryRow"><div>${e(s.agent || '升级前登录的会话')}<br><small>${time(s.expires)} 到期</small></div>${s.current ? '<b>当前</b>' : `<button data-device="${s.id}">退出</button>`}</div>`).join('')}`
    bind('#passwordForm', async (d) => {
      if (d.new !== d.repeat) return toast('两次输入不一致')
      await post('/api/me/password', d)
      await settings(tab)
      toast('密码已修改')
    })
    bind('#recoveryForm', async (d) => {
      const r = await post('/api/me/recovery', d)
      sheet(
        '仅显示一次，请妥善保管',
        `<input readonly value="${e(r.code)}"><small>退出后可在登录页用账号和此码重置密码。</small>`,
      )
    })
    actions('[data-device]', async (d) => {
      await post('/api/me/devices', { id: +d.device })
      await settings(tab)
    })
  }
  if (tab === 'prefs') {
    const p = me.prefs
    pane.innerHTML = `<form id="prefForm">
    <label>外观<select name="theme">${options({ light: '浅色', dark: '深色', system: '跟随系统' }, p.theme)}</select></label>
    <label>界面字号<select name="font">${options({ 14: '小', 15: '标准', 16: '中', 18: '大' }, p.font || 15)}</select></label>
    <label>默认阅读比例<select name="scale">${options({ auto: '自动', width: '适宽', page: '整页', 100: '100%', 125: '125%', 150: '150%' }, p.scale || 'auto')}</select></label>
    ${[
      ['focus', '默认专注阅读', false],
      ['shortcuts', '启用方向键翻页和 Ctrl+K 搜索', true],
      ['notify', '显示未读消息角标', true],
    ]
      .map(
        ([k, l, v]) =>
          `<label><input type="checkbox" name="${k}" ${(p[k] ?? v) ? 'checked' : ''}> ${l}</label>`,
      )
      .join('')}
    <small>字号影响界面、笔记和评论。原文件版面通过阅读比例调节。</small>${save}</form>`
    bind('#prefForm', async (d) => {
      for (const k of ['focus', 'shortcuts', 'notify']) d[k] = !!d[k]
      await post('/api/me/prefs', d)
      await identity()
      await badge()
      toast('设置已保存')
    })
  }
  if (tab === 'model') {
    const chats = await api('/api/chats')
    pane.innerHTML = `<form id="modelForm"><b>${me.connected ? '已配置 · ' + e(me.target) : '未配置模型'}</b>
      ${field('endpoint', 'OpenAI 兼容聊天接口', me.endpoint, 'type="url" placeholder="https://…/v1/chat/completions"')}
      ${field('model', '模型名称', me.model)}
      ${field('key', 'API 密钥（可选）', '', 'type="password" autocomplete="off"')}
      <small>仅在当前登录会话的服务内存保存密钥，保存时留空即清除。接口与模型都留空时使用已有环境配置。仅在发送时传输已确认的内容。</small>${save}</form>
      <div class="row"><b>最近 100 次问答</b><button id="clearChats">清空历史</button></div>
      ${chats.map((c) => `<details><summary>${date(c.stamp)} · ${e(c.question)}</summary><p class="lines">${e(c.answer)}</p></details>`).join('') || empty}`
    bind('#modelForm', async (d) => {
      await post('/api/me/model', d)
      await settings(tab)
      toast('模型设置已保存')
    })
    $('#clearChats').onclick = async () => {
      if (confirm('删除本账号的所有问答记录？')) {
        await api('/api/chats', 'DELETE')
        settings(tab)
      }
    }
  }
  if (tab === 'storage') {
    const r = await api('/api/storage')
    pane.innerHTML = `<b>我的文献 · ${r.count} 份 · 原件及阅读副本 ${mb(r.bytes)}（含回收站）</b>`
    if (!r.admin) {
      pane.innerHTML += '<p>整库备份由本机管理员管理。</p>'
      return
    }
    pane.innerHTML += `<small>全库 ${mb(r.database)} · ${e(r.path)}<br>备份包含所有账号与文献，未加密，请妥善保管。建议另存到其他磁盘。</small>
      <div class="row"><button class="primary" id="snapshot">立即备份</button><label><input type="checkbox" id="daily" ${r.daily ? 'checked' : ''}> 管理员每天首次打开文献库自动备份，保留最近 7 份自动备份</label></div>
      ${r.backups.map((b) => `<div class="entryRow"><div>${time(b.stamp)} · ${mb(b.size)}<br><small>${e(b.name)}</small></div><button data-restore="${e(b.name)}">恢复</button></div>`).join('') || empty}`
    actions('#snapshot', async () => {
      await post('/api/storage', { action: 'create' })
      await settings(tab)
      toast('已完成备份及校验')
    })
    $('#daily').onchange = async (ev) => {
      await post('/api/storage', { action: 'daily', on: ev.target.checked })
      toast('已保存备份设置')
    }
    actions('[data-restore]', (d) => {
      sheet(
        '恢复整库',
        `<p>将用 ${e(d.restore)} 覆盖所有账号和资料。系统会先备份当前库，再退出全部会话。恢复后请使用备份时的密码登录。</p><form id="recoverDB">${pass}<button class="danger">确认恢复整库</button></form>`,
      )
      bind('#recoverDB', async (data) => {
        await post('/api/storage', {
          ...data,
          action: 'restore',
          name: d.restore,
        })
        location.replace('/')
      })
    })
  }
  if (tab === 'admin') {
    const r = await api('/api/admin')
    pane.innerHTML = `<b>${r.users.length} 个账号 · ${r.online} 个有效会话 · 数据库 ${mb(r.dbsize)}</b>
      ${r.users.map((u) => `<div class="entryRow">${e(u.name)} · ${u.total} 份文献 ${u.id === +$('#app').dataset.user ? '管理员' : `<button data-account="${u.id}" data-off="${u.disabled}">${u.disabled ? '启用' : '停用'}</button>`}</div>`).join('')}
      <b>最近系统操作</b>${r.logs.map((l) => `<small>${time(l.stamp)} · ${e(l.name)} · ${e(l.action)}</small>`).join('') || empty}`
    actions('[data-account]', async (d) => {
      if (confirm('确认更改账号状态？停用会立即退出其所有会话。')) {
        await post('/api/admin', { user: +d.account, disabled: d.off === '0' })
        await settings(tab)
      }
    })
  }
}

export async function chooseFolder(f) {
  currentFolder = f
  const bar = $('#folderBar')
  bar.hidden = !f
  bar.innerHTML = f
    ? `<b>文件夹 · ${e(f.name)}</b><button id="leaveFolder">清除</button>`
    : ''
  if (f) $('#leaveFolder').onclick = () => chooseFolder(null)
  $('[data-batch=remove]').hidden = !f
  hooks.render()
}
async function folders(ids) {
  const list = await api('/api/folders')
  sheet(
    ids ? '加入文件夹' : '我的文件夹',
    `<form class="row" id="createFolder"><input name="name" placeholder="新文件夹名称" required maxlength="60"><button class="primary">新建</button></form>
    <small>同一份文献可放入多个文件夹。删除文件夹会保留文献。</small>
    ${
      list
        .map(
          (
            f,
          ) => `<div class="entryRow"><button class="link wrap" data-folder="${f.id}">${e(f.name)} · ${f.docs.length}</button>
    ${ids ? '' : `<div><button data-rename="${f.id}">改名</button> <button data-drop="${f.id}">删除</button></div>`}</div>`,
        )
        .join('') || empty
    }`,
  )
  bind('#createFolder', async (d) => {
    await post('/api/folders', d)
    await folders(ids)
  })
  actions('[data-folder]', async (d) => {
    const f = list.find((x) => x.id === +d.folder)
    if (ids) await batch('add', ids, f.id)
    else {
      $('#query').value = ''
      $('#resetFilters').click()
      $('[data-view=all]').click()
      await chooseFolder(f)
      await hooks.refresh()
    }
    modal.close()
  })
  actions('[data-rename],[data-drop]', async (d) => {
    const id = +(d.rename || d.drop)
    const name = d.rename
      ? prompt('文件夹名称', list.find((x) => x.id === id).name)
      : confirm('删除文件夹？原文献会保留。')
    if (!name) return
    await post('/api/folders', {
      id,
      name: d.drop ? '' : name,
      remove: !!d.drop,
    })
    if (currentFolder?.id === id) chooseFolder(null)
    await folders(ids)
  })
}
export async function batch(action, ids, folder) {
  if (!ids.length) return toast('请先勾选文献')
  if (action === 'add' && !folder) return folders(ids)
  if (
    action === 'trash' &&
    !confirm(
      '将所选 ' +
        ids.length +
        ' 份文献移入回收站？分享将暂停，仅可操作自己的文献。',
    )
  )
    return
  if (
    action === 'purge' &&
    prompt('此操作不可撤销。输入“永久删除”以确认删除所选原件、笔记和分享。') !==
      '永久删除'
  )
    return
  await post('/api/batch', {
    action,
    ids,
    folder: folder || currentFolder?.id,
    confirm: action === 'purge' ? '永久删除' : '',
  })
  if (currentFolder)
    chooseFolder(
      (await api('/api/folders')).find((f) => f.id === currentFolder.id),
    )
  await hooks.refresh()
  toast('已处理 ' + ids.length + ' 份文献')
}
async function trash() {
  const docs = await api('/api/trash')
  sheet(
    '回收站',
    `<small>不会自动清空。恢复时会重新启用仍有效的分享权限。</small>
    ${docs.length ? '<div class="row"><label><input type="checkbox" id="allTrash"> 全选</label><button data-trash="restore">恢复所选</button><button class="danger" data-trash="purge">永久删除</button></div>' : ''}
    ${docs.map((d) => `<label class="entryRow"><span><input type="checkbox" class="trashId" value="${d.id}"> ${e(d.title)}</span><small>${date(d.removed)}</small></label>`).join('') || empty}`,
  )
  if (!docs.length) return
  $('#allTrash').onchange = (ev) =>
    all('.trashId').forEach((i) => (i.checked = ev.target.checked))
  actions('[data-trash]', async (d) => {
    const ids = all('.trashId:checked').map((i) => +i.value)
    if (!ids.length) return toast('请选择文献')
    await batch(d.trash, ids)
    await trash()
  })
}
export async function team(doc) {
  const path = '/api/docs/' + doc + '/team'
  const members = await api(path)
  const levels = {
    view: '仅查看',
    annotate: '可批注',
    blocked: '禁止访问',
    inherit: '仅按链接授权',
  }
  sheet(
    '文献成员权限',
    `<small>直接授权优先于分享链接，持续有效，直到更改。选择“仅按链接授权”可撤销直接授权，选择“禁止访问”可同时阻止通过链接加入。</small>
    <form id="invite" class="row"><input required name="name" placeholder="本机账号登录名"><select name="level">${options(levels)}</select><button class="primary">设置权限</button></form>
    ${members.map((m) => `<div class="entryRow"><b>${e(m.name)}</b><small>${m.role === 'owner' ? '' : levels[m.role]}</small>${m.role === 'owner' ? '所有者' : `<select data-member="${e(m.name)}">${options(levels, m.direct || 'inherit')}</select>`}</div>`).join('')}`,
  )
  bind('#invite', async (d) => {
    await post(path, d)
    await team(doc)
  })
  all('[data-member]').forEach(
    (s) =>
      (s.onchange = async () => {
        await post(path, { name: s.dataset.member, level: s.value })
        await team(doc)
      }),
  )
}
async function sharing() {
  const list = await api('/api/sharing')
  sheet(
    '我的分享',
    `<small>按文献管理链接和成员。访问次数统计其他用户打开阅读器的次数。</small>
    ${
      list
        .map(
          (d) => `<section class="panelCard"><b>${e(d.title)}</b>
    <p>${d.links.length} 条链接 · ${d.team.filter((m) => !['blocked', 'owner'].includes(m.role)).length} 位成员</p>
    <div class="row"><button data-links="${d.id}">管理链接</button><button data-team="${d.id}">成员权限</button></div>
    ${d.visits.map((v) => `<small>${e(v.name)} · ${v.times} 次 · 最近 ${time(v.last)}</small>`).join('<br>')}</section>`,
        )
        .join('') || empty
    }`,
    true,
  )
  actions('[data-team]', (d) => team(+d.team))
  actions('[data-links]', (d) =>
    hooks.shares(
      list.find((x) => x.id === +d.links),
      '/api/docs/' + d.links,
    ),
  )
}
const href = (n) =>
  '/read/' +
  n.doc +
  '?page=' +
  (n.page || 1) +
  (n.note ? '&note=' + n.note : '')
async function badge() {
  if (document.hidden || !me) return
  if (me.prefs.notify === false) {
    $('#badge').hidden = true
    return
  }
  const count = (await api('/api/inbox')).filter((m) => !m.seen).length
  $('#badge').hidden = !count
  $('#badge').textContent = count
}
async function inbox() {
  const list = await api('/api/inbox')
  sheet(
    '消息中心',
    `<div class="row"><b>${list.filter((m) => !m.seen).length} 条未读</b><button id="readAll">全部标为已读</button></div>
    ${list.map((m) => `<a class="panelCard" href="${href(m)}" data-mail="${m.id}">${m.seen ? '' : '● '}${e(m.name)} ${e(m.kind)}<br>${e(m.title)} · ${time(m.created)}</a>`).join('') || empty}`,
  )
  actions('[data-mail]', async (d, b) => {
    await post('/api/inbox', { id: +d.mail })
    location.href = b.href
  })
  $('#readAll').onclick = async () => {
    await post('/api/inbox', { id: 0 })
    await badge()
    inbox()
  }
}
async function journal(pending) {
  const list = (await api('/api/journal')).filter((n) =>
    pending
      ? !n.done && !!(n.kind === 'comment' || n.thread || n.mentioned)
      : n.user === +$('#app').dataset.user,
  )
  const marks = pending ? [] : await api('/api/bookmarks')
  sheet(
    pending ? '待处理讨论' : '我的笔记与书签',
    `<div class="row"><input type="search" id="noteQuery" placeholder="搜索文献、摘录、笔记、回复或书签"><button id="notesTxt">导出筛选结果</button></div>
    <div id="notebook" class="stacked"></div>`,
    true,
  )
  const entries = [
    ...marks.map((m) => ({ ...m, body: '书签 · ' + m.label })),
    ...list.map((n) => ({ ...n, note: n.id })),
  ]
  let found
  function show() {
    found = entries.filter((n) =>
      [n.title, n.quote, n.body, n.thread]
        .join(' ')
        .toLowerCase()
        .includes($('#noteQuery').value.trim().toLowerCase()),
    )
    $('#notebook').innerHTML =
      found
        .map(
          (
            n,
          ) => `<div class="panelCard"><a href="${href(n)}">${e(n.title)} · 第 ${n.page} 页</a> <small>${e(n.name)} ${n.done ? '已解决' : ''}</small>
    ${n.quote ? '<blockquote>' + e(n.quote) + '</blockquote>' : ''}<div class="lines">${e(n.body === n.quote ? '' : n.body)}</div><small class="lines">${e(n.thread)}</small></div>`,
        )
        .join('') || empty
  }
  $('#noteQuery').oninput = show
  show()
  $('#notesTxt').onclick = () => {
    if (!found.length) return toast('暂无内容')
    const a = document.createElement('a')
    a.download = 'DocuNest-笔记.txt'
    a.href = URL.createObjectURL(
      new Blob([
        '\ufeff' +
          found
            .map((n) =>
              [
                n.title + ' · 第 ' + n.page + ' 页',
                n.quote,
                n.body,
                n.thread,
                location.origin + href(n),
              ]
                .filter(Boolean)
                .join('\n'),
            )
            .join('\n\n'),
      ]),
    )
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }
}

async function network() {
  const docs = await api('/api/docs')
  sheet(
    '知识图谱',
    `<div class="row"><input id="graphQuery" placeholder="按标题、作者或关键词筛选"><label>最少共同项 <select id="common"><option>1</option><option>2</option><option>3</option></select></label></div>
    <small>相同作者或关键词形成连线，忽略库内过半文献共有的关键词。最多显示 60 篇，点击节点查看局部图谱。</small>
    <div id="net"></div><div id="nodes"></div>`,
    true,
  )
  function draw() {
    const q = $('#graphQuery').value.trim().toLowerCase()
    const split = (s) =>
      s
        .toLowerCase()
        .split(/[,，、;；\n]/)
        .map((t) => t.trim())
        .filter(Boolean)
    const tags = new Map()
    for (const d of docs)
      for (const t of new Set(split(d.tags)))
        tags.set(t, (tags.get(t) || 0) + 1)
    const group = docs
      .filter((d) =>
        [d.title, d.authors, d.tags].join(' ').toLowerCase().includes(q),
      )
      .slice(0, 60)
    const dots = group.map((d, i) => {
      const a = (i * 2 * Math.PI) / group.length
      return {
        ...d,
        x: 380 + 300 * Math.cos(a),
        y: 220 + 184 * Math.sin(a),
        keys: new Set([
          ...split(d.authors),
          ...split(d.tags).filter(
            (t) => tags.get(t) <= Math.max(2, docs.length / 2),
          ),
        ]),
        edges: [],
      }
    })
    let lines = ''
    dots.forEach((d, i) =>
      dots.slice(i + 1).forEach((n) => {
        const common = [...d.keys].filter((t) => n.keys.has(t))
        if (common.length < +$('#common').value) return
        lines += `<line x1="${d.x}" y1="${d.y}" x2="${n.x}" y2="${n.y}" stroke="#84a8df" stroke-opacity=".6"><title>${e(common.join('、'))}</title></line>`
        d.edges.push(...common)
        n.edges.push(...common)
      }),
    )
    $('#net').innerHTML = dots.length
      ? `<svg viewBox="0 0 760 440">${lines}${dots.map((n, i) => `<a data-node="${n.id}" href="/read/${n.id}"><title>${e(n.title)}</title><circle cx="${n.x}" cy="${n.y}" r="14" fill="${n.edges.length ? '#2259d9' : '#71839f'}"/><text x="${n.x}" y="${n.y + 4}" text-anchor="middle" fill="white" font-size="12">${i + 1}</text></a>`).join('')}</svg>`
      : empty
    $('#nodes').innerHTML = dots
      .map(
        (n, i) =>
          `<div class="entryRow"><button class="link wrap" data-node="${n.id}">${i + 1}. ${e(n.title)}</button><small>${e([...new Set(n.edges)].slice(0, 4).join(' / '))}</small><a href="/read/${n.id}">阅读</a></div>`,
      )
      .join('')
    actions('[data-node]', (d) => graph(+d.node))
  }
  $('#graphQuery').oninput = $('#common').onchange = draw
  draw()
}

async function stats() {
  sheet(
    '阅读统计',
    `<select id="period">${options({ 1: '近 1 天', 3: '近 3 天', 7: '近 7 天', 30: '近 30 天', 365: '近 365 天', year: '本年度' }, 7)}</select>
    <div id="trends" class="stacked"></div><small>仅显示有记录的时段。阅读时长从升级后开始估算，后台或连续两分钟未操作暂停计时。</small><div id="visits"></div>`,
    true,
  )
  const show = async () => {
    const period = $('#period').value
    const [points, visits] = await Promise.all([
      api('/api/trends?period=' + period),
      api('/api/history?days=' + (period === 'year' ? '365&year=1' : period)),
    ])
    if (!$('#trends') || $('#period').value !== period) return
    const max = Math.max(1, ...points.map((p) => p.opens))
    $('#trends').innerHTML =
      `<b>${visits.length} 篇 · 打开 ${points.reduce((s, p) => s + p.opens, 0)} 次 · 约 ${(points.reduce((s, p) => s + p.seconds, 0) / 60).toFixed(1)} 分钟</b>` +
      points
        .map(
          (p) =>
            `<div class="row"><small>${p.stamp}</small><progress value="${p.opens}" max="${max}"></progress><span>${p.opens} 次 · ${(p.seconds / 60).toFixed(1)} 分钟</span></div>`,
        )
        .join('')
    $('#visits').innerHTML =
      visits
        .map(
          (v) =>
            `<div class="entryRow"><a href="/read/${v.doc}">${e(v.title)}</a><small>${v.times} 次 · ${date(v.last)}</small></div>`,
        )
        .join('') || empty
  }
  $('#period').onchange = show
  await show()
}

export function startCenter(apiHooks) {
  hooks = apiHooks
  const panels = {
    folders: () => folders(),
    journal: () => journal(false),
    pending: () => journal(true),
    trash,
    sharing,
    inbox,
    network,
  }
  actions('[data-panel]', (d) => {
    $('#personal').open = false
    return panels[d.panel] ? panels[d.panel]() : settings(d.panel)
  })
  document.addEventListener('click', (ev) => {
    if (!ev.target.closest('#personal')) $('#personal').open = false
  })
  $('#history').onclick = stats
  $('#bell').onclick = inbox
  $('#refine').onclick = () => {
    $('#advanced').hidden = !$('#advanced').hidden
    hooks.render()
  }
  $('#advanced').oninput = () => {
    $('#refine').classList.toggle(
      'active',
      all('#advanced input,#advanced select').some((el) => el.value),
    )
    hooks.render()
  }
  $('#resetFilters').onclick = () => {
    all('#advanced input,#advanced select').forEach((el) => (el.value = ''))
    $('#advanced').oninput()
  }
  $('#bulk').onclick = () => {
    $('#bulkBar').hidden = !$('#bulkBar').hidden
    $('#bulk').textContent = $('#bulkBar').hidden ? '批量管理' : '完成'
    hooks.render()
  }
  const ids = () =>
    all('.selectDoc:checked').map((el) => +el.closest('article').dataset.id)
  $('#list').onchange = () => {
    $('#picked').textContent = '已选 ' + ids().length + ' 份'
    $('#every').checked =
      !!ids().length && ids().length === all('.selectDoc').length
  }
  $('#every').onchange = (ev) => {
    all('.selectDoc').forEach((el) => (el.checked = ev.target.checked))
    $('#list').onchange()
  }
  actions('[data-batch]', (d) => batch(d.batch, ids()))
  document.addEventListener('keydown', (ev) => {
    if (
      me?.prefs.shortcuts !== false &&
      ev.ctrlKey &&
      ev.key.toLowerCase() === 'k' &&
      !modal.open
    ) {
      ev.preventDefault()
      $('#query').focus()
    }
  })
  identity().then(badge)
  setInterval(() => badge().catch(() => {}), 10000)
}
