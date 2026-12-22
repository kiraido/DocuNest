import {
  startCenter,
  batch,
  currentFolder,
  team,
  chooseFolder,
} from './center.js'
import {
  $,
  api,
  toast,
  sheet,
  modal,
  graph,
  assistant,
  escape as esc,
  date,
  roles,
} from './shared.js'
let docs = [],
  view = 'all',
  version = 0
const labels = {
  all: '全部文献',
  favorite: '我的收藏',
  recent: '最近阅读',
  shared: '协作文献',
}
async function refresh() {
  const current = ++version
  const result = await api(
    '/api/docs?q=' + encodeURIComponent($('#query').value),
  )
  if (current !== version) return
  docs = result
  render()
}
function render() {
  const visible = docs
    .filter((d) => {
      const day = new Date(d.created * 1000).toLocaleDateString('sv-SE')
      const val = (id) =>
        $('#' + id)
          .value.trim()
          .toLowerCase()
      const flags = {
        mine: d.role === 'owner',
        notes: d.notes > 0,
        new: !d.touched,
      }
      return (
        (!currentFolder || currentFolder.docs.includes(d.id)) &&
        (!val('format') ||
          d.filename.toLowerCase().endsWith('.' + val('format'))) &&
        d.authors.toLowerCase().includes(val('author')) &&
        d.tags.toLowerCase().includes(val('keyword')) &&
        (!val('since') || day >= val('since')) &&
        (!val('until') || day <= val('until')) &&
        (!val('scope') || flags[val('scope')])
      )
    })
    .filter(
      (d) =>
        view === 'all' ||
        (view === 'recent' && d.touched) ||
        (view === 'favorite' && d.favorite) ||
        (view === 'shared' && d.role !== 'owner'),
    )
  $('#every').checked = false
  $('#picked').textContent = '已选 0 份'
  const sort = $('#order').value
  if (sort === 'created') visible.sort((a, b) => b.created - a.created)
  else if (sort === 'title')
    visible.sort((a, b) => a.title.localeCompare(b.title, 'zh'))
  else if (view === 'recent') visible.sort((a, b) => b.touched - a.touched)
  $('#title').textContent = labels[view]
  $('#count').textContent = visible.length
  const last = docs
    .filter((d) => d.touched)
    .sort((a, b) => b.touched - a.touched)[0]
  const resume = $('#resume')
  resume.hidden =
    !!currentFolder ||
    !$('#advanced').hidden ||
    !$('#bulkBar').hidden ||
    !last ||
    !!$('#query').value ||
    view !== 'all'
  if (!resume.hidden)
    resume.innerHTML = `<a href="/read/${last.id}">
    <div><small>继续上次阅读</small><h2>${esc(last.title)}</h2>
    <div class="row"><progress max="${last.pages}" value="${last.page}"></progress><span>第 ${last.page} / ${last.pages} 页</span> · ${last.notes} 条笔记</div></div>
    <span class="resumeBtn">继续阅读　→</span></a>`
  $('#list').innerHTML =
    visible
      .map((d) => {
        const tags = d.tags
          .split(/[,，、;；]+/)
          .map((t) => t.trim())
          .filter(Boolean)
          .slice(0, 5)
        const ext = esc(d.filename.split('.').pop().toUpperCase())
        return `<article data-id="${d.id}">
       ${$('#bulkBar').hidden ? '' : '<input type="checkbox" class="selectDoc" aria-label="选择文献">'}
       <a class="preview" href="/read/${d.id}"><img class="cover" loading="lazy" alt="" src="/api/docs/${d.id}/pages/1?width=200"><small>${ext}</small></a>
       <div class="info">
        <div class="row"><a class="title" href="/read/${d.id}">${esc(d.title)}</a>
          <div class="spacer"></div><button class="link star" data-act="favorite" aria-pressed="${!!d.favorite}" aria-label="收藏">${d.favorite ? '★' : '☆'}</button>
          <details><summary aria-label="更多操作">•••</summary><div class="options">
            <button data-act="file">加入文件夹</button><a href="/api/docs/${d.id}/file">下载原件</a>
            ${d.role === 'owner' ? '<button data-act="edit">编辑信息</button><button data-act="delete" class="danger">删除文献</button>' : ''}</div>
          </details></div>
        <small class="meta">${esc(d.authors || '作者未标注')}　·　${date(d.created)} 导入　·　${d.pages} 页　·　${d.notes} 条笔记　${d.role === 'owner' ? '' : roles[d.role]}</small>
        <p class="abstract">${esc(d.abstract || '暂无摘要')}</p>
        <div class="row actions">${tags.map((t) => `<button data-act="tag" class="tag">${esc(t)}</button>`).join('')}
          <div class="spacer"></div>
          <button data-act="graph">关联图谱</button>
          ${d.role === 'owner' ? '<button data-act="share">分享</button>' : ''}
          <a class="read" href="/read/${d.id}">${d.touched ? '继续阅读' : '开始阅读'} →</a>
        </div>
       </div></article>`
      })
      .join('') ||
    `<div class="empty"><div class="book">▤</div><h2>${$('#query').value ? '未找到匹配的文献' : view === 'all' ? '开始建立你的文献库' : '这里还没有文献'}</h2>
    <p>${view === 'all' ? '点击「导入文献」或将 PDF、Word、Excel、PowerPoint 文件拖到这里。' : '可在全部文献中阅读、收藏，或通过分享链接加入协作。'}</p></div>`
}
$('#nav').onclick = (e) => {
  const tab = e.target.closest('[data-view]')
  if (!tab) return
  $('#nav .active').classList.remove('active')
  tab.classList.add('active')
  view = tab.dataset.view
  render()
}
let delay
$('#query').oninput = () => {
  clearTimeout(delay)
  delay = setTimeout(refresh, 220)
}
$('#order').onchange = render
$('#upload').onclick = () => $('#files').click()
$('#files').onchange = (e) => upload([...e.target.files])
document.ondragover = (e) => e.preventDefault()
document.ondrop = (e) => {
  e.preventDefault()
  upload([...e.dataTransfer.files])
}
async function upload(files) {
  if (!files.length || $('#upload').disabled) return
  const failed = []
  $('#upload').disabled = true
  try {
    for (const [i, file] of files.entries()) {
      $('#upload').textContent = `导入中 ${i + 1}/${files.length}`
      const data = new FormData()
      data.append('file', file)
      try {
        const saved = await api('/api/docs', 'POST', data)
        if (currentFolder) {
          await api('/api/batch', 'POST', {
            ids: [saved.id],
            folder: currentFolder.id,
            action: 'add',
          })
          currentFolder.docs.push(saved.id)
        }
      } catch (error) {
        failed.push(file.name + ' · ' + error.message)
      }
    }
    $('#resetFilters').click()
    $('#query').value = ''
    $('[data-view=all]').click()
    await refresh()
    if (failed.length)
      sheet('部分文件未导入', failed.map((v) => `<p>${esc(v)}</p>`).join(''))
    else toast('已导入 ' + files.length + ' 篇文献')
  } finally {
    $('#upload').textContent = '＋ 导入文献'
    $('#files').value = ''
    $('#upload').disabled = false
  }
}
$('#list').onclick = async (e) => {
  const act = e.target.dataset.act
  if (!act) return
  if (act === 'tag') {
    $('#query').value = e.target.textContent
    return refresh()
  }
  e.target.closest('details')?.removeAttribute('open')
  const d = docs.find((d) => d.id === +e.target.closest('article').dataset.id)
  const url = '/api/docs/' + d.id
  if (act === 'file') return batch('add', [d.id])
  if (act === 'graph') return graph(d.id)
  if (act === 'share') return shares(d, url)
  if (act === 'edit') {
    sheet(
      '编辑文献信息',
      `<form id="edit">
    <label>标题<input required name="title" value="${esc(d.title)}"></label>
    <label>作者<input name="authors" value="${esc(d.authors)}"></label>
    <label>关键词<input name="tags" value="${esc(d.tags)}" placeholder="多个关键词用逗号分隔"></label>
    <label>摘要<textarea name="abstract" rows="5">${esc(d.abstract)}</textarea></label>
    <button class="primary">保存</button></form>`,
    )
    $('#edit').onsubmit = async (ev) => {
      ev.preventDefault()
      await api(url, 'PATCH', Object.fromEntries(new FormData(ev.target)))
      modal.close()
      refresh()
    }
    return
  }
  if (act === 'favorite')
    await api(url + '/reading', 'POST', { favorite: !d.favorite })
  if (act === 'delete') {
    if (
      !confirm(
        '移入回收站：《' + d.title + '》？原件和批注会保留，分享暂时停用。',
      )
    )
      return
    await api(url, 'DELETE')
  }
  refresh()
}
async function shares(d, url) {
  const path = url + '/shares'
  const data = await api(path)
  sheet(
    '分享文献',
    `<div class="row"><b>${esc(d.title)}</b><button id="team">成员权限</button></div>
  <form class="row" id="share">
    <select name="level"><option value="view">仅查看</option><option value="annotate">可批注</option></select>
    <label>有效天数 <input class="short" type="number" name="days" required min="0" max="3650" value="7"></label>
    <button class="primary">生成链接</button>
  </form><small>0 表示永久有效。默认仅本机可用，接收者需在同一服务登录。更新时按上方权限及天数重新计时。</small>
  ${data
    .map(
      (
        r,
      ) => `<div class="shareitem"><b>${roles[r.level]}</b> · ${r.expires ? date(r.expires) + ' 到期' : '永久'} · ${r.joined} 人加入
    <input readonly value="${location.origin}/s/${r.code}">
    <div class="row" data-id="${r.code}"><button data-do="copy">复制</button><button data-do="update">按上方设置更新</button><button data-do="remove" class="danger">撤销</button></div></div>`,
    )
    .join('')}`,
  )
  $('#team').onclick = () => team(d.id)
  const form = $('#share')
  const settings = () => ({ level: form.level.value, days: +form.days.value })
  form.onsubmit = async (e) => {
    e.preventDefault()
    form.querySelector('button').disabled = true
    try {
      await api(path, 'POST', settings())
      await shares(d, url)
    } finally {
      form.querySelector('button').disabled = false
    }
  }
  document.querySelectorAll('[data-do]').forEach(
    (el) =>
      (el.onclick = async () => {
        const code = el.parentElement.dataset.id,
          action = el.dataset.do
        if (action === 'copy') {
          const input = el.parentElement.previousElementSibling
          input.select()
          try {
            await navigator.clipboard.writeText(input.value)
            toast('已复制分享链接')
          } catch {
            toast('链接已选中，请按 Ctrl+C 复制')
          }
          return
        }
        if (action === 'remove' && confirm('确定撤销该链接？'))
          await api(path + '/' + code, 'DELETE')
        if (action === 'update' && form.reportValidity())
          await api(path + '/' + code, 'PATCH', settings())
        shares(d, url)
      }),
  )
}
$('#ai').onclick = () => assistant()
startCenter({ render, refresh, shares })
const listKey = 'docunest-list-' + $('#app').dataset.user
document.addEventListener('click', (e) => {
  if (!e.target.closest('a[href^="/read/"]')) return
  sessionStorage.setItem(
    listKey,
    JSON.stringify({
      view,
      q: $('#query').value,
      order: $('#order').value,
      y: scrollY,
      folder: currentFolder?.id,
      advanced: !$('#advanced').hidden,
      filters: Object.fromEntries(
        [...document.querySelectorAll('#advanced input,#advanced select')].map(
          (el) => [el.id, el.value],
        ),
      ),
    }),
  )
})
const returning = location.hash === '#return'
const saved = returning && JSON.parse(sessionStorage.getItem(listKey) || 'null')
if (returning) history.replaceState(null, '', '/')
if (saved) {
  for (const el of document.querySelectorAll(
    '#advanced input,#advanced select',
  ))
    el.value = saved.filters?.[el.id] || ''
  $('#advanced').hidden = !saved.advanced
  $('#advanced').oninput()
  $('#query').value = saved.q
  $('#order').value = saved.order
  $('#nav [data-view="' + saved.view + '"]')?.click()
}
async function openLibrary() {
  if (saved?.folder)
    await chooseFolder(
      (await api('/api/folders')).find((f) => f.id === saved.folder),
    )
  await refresh()
  if (saved) requestAnimationFrame(() => scrollTo(0, saved.y))
}
openLibrary()
window.onpageshow = (e) => {
  if (e.persisted) refresh()
}

document.addEventListener('click', (e) => {
  document.querySelectorAll('details[open]').forEach((menu) => {
    if (!menu.contains(e.target)) menu.open = false
  })
})
function density(compact) {
  $('#list').classList.toggle('compact', compact)
  $('#density').textContent = compact ? '摘要列表' : '紧凑列表'
  $('#density').setAttribute('aria-pressed', String(compact))
}
density(localStorage.getItem('nest-density') === 'compact')
$('#density').onclick = () => {
  const compact = !$('#list').classList.contains('compact')
  density(compact)
  localStorage.setItem('nest-density', compact ? 'compact' : 'normal')
}
const icons = {
  folders:
    'M2 6a2 2 0 0 1 2-2h5l3 3h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z M2 10h20',
  journal: 'M5 3h14v18l-7-5-7 5z M9 8h6',
  trash: 'M3 6h18 M9 6V3h6v3 M5 6l1 15h12l1-15 M10 10v7 M14 10v7',
  sharing:
    'M8 11l8-5 M8 13l8 5 M8 12a3 3 0 1 1 0-.1 M22 5a3 3 0 1 1 0-.1 M22 19a3 3 0 1 1 0-.1',
  pending: 'M3 4h18v13H9l-6 4z M8 10h.1 M12 10h.1 M16 10h.1',
  inbox: 'M2 5h20v14H2z M2 5l10 8L22 5',
  network:
    'M12 6L5 17h14Z M15 5a3 3 0 1 1 0-.1 M8 18a3 3 0 1 1 0-.1 M22 18a3 3 0 1 1 0-.1',
  prefs:
    'M3 6h5m4 0h9M3 12h11m4 0h3M3 18h3m4 0h11 M12 6a2 2 0 1 1 0-.1 M18 12a2 2 0 1 1 0-.1 M10 18a2 2 0 1 1 0-.1',

  books: 'M4 4h4v16H4z M11 4v16 M14 5l4-1 3 15-4 1z',
  clock: 'M12 3a9 9 0 1 0 .01 0 M12 7v5l4 2',
  star: 'M12 3l2.9 5.7 6.1 1-4.5 4.4 1 6.3-5.5-3-5.5 3 1-6.3L3 9.7l6.1-1z',
  users:
    'M9 4a3.5 3.5 0 1 0 .01 0 M2 20c0-9 14-9 14 0 M16 4c5 0 5 7 0 7 M17 14q5 1 5 6',
  ai: 'M10 4q0 8 8 8-8 0-8 8 0-8-8-8 8 0 8-8 M19 2v6m-3-3h6',
  chart: 'M4 3v17h17 M9 15V9m5 6V4m5 11v-4',
  disk: 'M3 6C3 1 21 1 21 6S3 11 3 6v12c0 5 18 5 18 0V6 M3 12c0 5 18 5 18 0',
}
document.querySelectorAll('[data-icon]').forEach((el) => {
  el.innerHTML =
    '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="' +
    icons[el.dataset.icon] +
    '"/></svg>'
})
