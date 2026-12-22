import {
  $,
  api,
  toast,
  sheet,
  graph,
  assistant,
  escape as esc,
  roles,
  date,
} from './shared.js'

import { applyPrefs } from './center.js'
let preferences = {}
const doc = +$('#app').dataset.doc,
  user = +$('#app').dataset.user,
  base = '/api/docs/' + doc
const paper = $('#paper'),
  image = $('#image'),
  form = $('#write')
const kinds = { note: '笔记', highlight: '高亮', comment: '评论' }
let item,
  page,
  notes = [],
  mode = '',
  start,
  selection,
  zoom = 1,
  loading = false
let syncing = false,
  pending = false
let chars = [],
  quote = '',
  boxes = [],
  color = 'gold',
  active = 0
const pick = $('#pick')
const replyDrafts = new Map()
async function sync() {
  if (syncing) {
    pending = true
    return
  }
  if (document.hidden) return
  syncing = true
  try {
    const latest = await api(base)
    if (latest.role !== item.role) location.reload()
    const [list, people] = await Promise.all([
      api(base + '/notes'),
      api(base + '/presence', 'POST'),
    ])
    $('#presence').textContent =
      '在线 · ' + people.map((u) => u.name).join('、')
    if (JSON.stringify(notes) !== JSON.stringify(list)) {
      notes = list
      renderNotes()
    }
  } catch (error) {
    if (error.message.includes('分享已失效')) location.replace('/')
    else toast('同步暂停，下次自动重试')
  } finally {
    syncing = false
    if (pending) {
      pending = false
      sync()
    }
  }
}
async function openPage(n, open = false, restoring = false) {
  if (!open && n === page) {
    if (viewport.scrollTop) remember()
    viewport.scrollTop = 0
    return
  }
  if (loading) return
  if (!Number.isInteger(n) || n < 1 || n > item.pages) {
    $('#page').value = page
    return
  }
  if (
    !open &&
    form.body.value.trim() &&
    n !== page &&
    !confirm('当前笔记尚未保存，仍要翻页吗？')
  ) {
    $('#page').value = page
    return
  }
  const previous = page && locationNow()
  loading = true
  viewport.setAttribute('aria-busy', 'true')
  try {
    const resolution = Math.min(
      2100,
      Math.max(1650, Math.ceil(viewport.clientWidth * devicePixelRatio * 1.3)),
    )
    const url = base + '/pages/' + n + '?width=' + resolution
    const response = await api(url, 'GET', undefined, true)
    const blob = URL.createObjectURL(await response.blob())
    const old = image.src
    image.src = blob
    await image.decode()
    if (old.startsWith('blob:')) URL.revokeObjectURL(old)
    if (previous && !restoring) remember(previous)
    page = n
    chars = []
    active = 0
    await api(base + '/pages/' + n + '/text')
      .then((lines) => {
        if (page !== n) return
        chars = lines.flatMap((line, i) => line.map((c) => [...c, i]))
        paper.classList.toggle('hasText', !!chars.length)
        if (!chars.length) toast('本页无文字层，可用「截图识字」提取文字')
      })
      .catch(() => toast('文字层加载失败，仍可框选区域'))
    $('#page').value = n
    $('#prev').disabled = n === 1
    $('#next').disabled = n === item.pages
    bounds = tableBounds()
    layout()
    viewport.scrollTop = 0
    form.reset()
    resetRect()
    renderNotes()
    await api(base + '/reading', 'POST', { page, open })
  } catch (error) {
    toast('页面加载失败，请刷新后重试')
  } finally {
    loading = false
    viewport.setAttribute('aria-busy', 'false')
  }
}
function marks() {
  const box = (r, cls, id = '') =>
    `<div class="box ${cls}" data-note="${id}" style="left:${r[0] * 100}%;top:${r[1] * 100}%;width:${r[2] * 100}%;height:${r[3] * 100}%"></div>`
  $('#marks').innerHTML =
    notes
      .filter((n) => n.page === page && n.rect)
      .map((n) =>
        (n.boxes.length ? n.boxes : [n.rect])
          .map((r) =>
            box(
              r,
              [
                n.kind,
                n.color || 'gold',
                n.done ? 'resolved' : '',
                active === n.id ? 'current' : '',
              ].join(' '),
              n.id,
            ),
          )
          .join(''),
      )
      .join('') +
    (selection
      ? (boxes.length ? boxes : [selection])
          .map((r) => box(r, 'draft'))
          .join('')
      : '')
}
function renderNotes() {
  const kind = $('#filter').value
  const focused = document.activeElement.closest('.replyBox')
  const restore = focused && [
    focused.id,
    focused.selectionStart,
    focused.selectionEnd,
  ]
  const canWrite = item.role !== 'view'
  $('#noteList').innerHTML =
    notes
      .filter((n) =>
        kind === 'done'
          ? n.done
          : kind === 'open'
            ? !n.done
            : !kind || n.kind === kind,
      )
      .map(
        (
          n,
        ) => `<div class="note ${n.color || 'gold'} ${n.id === active ? 'chosen' : ''}" id="n${n.id}" data-id="${n.id}">
    <div class="row"><button class="link" data-page="${n.page}">第 ${n.page} 页</button><small>${kinds[n.kind]} · ${esc(n.name)}</small></div>
    ${n.quote ? '<blockquote>' + esc(n.quote) + '</blockquote>' : ''}
    ${n.body !== n.quote ? '<p>' + esc(n.body) + '</p>' : ''}
    ${n.replies.map((r) => '<div class="response"><b>' + esc(r.name) + '</b> · ' + date(r.created) + '<p>' + esc(r.body) + '</p></div>').join('')}
    ${n.done ? '<small class="closed">✓ 已解决</small>' : ''}
    ${canWrite && !n.done && replyDrafts.has(n.id) ? '<textarea class="replyBox" id="r' + n.id + '" maxlength="4000" placeholder="回复这条批注…">' + esc(replyDrafts.get(n.id)) + '</textarea>' : ''}
    <div class="row"><small>${date(n.created)}</small><div class="spacer"></div>
    ${canWrite && !n.done && replyDrafts.has(n.id) ? '<button class="link" data-act="cancelReply">取消</button>' : ''}
    ${canWrite && !n.done ? '<button class="link" data-act="reply">' + (replyDrafts.has(n.id) ? '发送' : '回复') + '</button>' : ''}
    ${canWrite && (item.role === 'owner' || n.user === user) ? '<button class="link" data-act="resolve">' + (n.done ? '重开' : '解决') + '</button>' : ''}
    ${n.user === user && item.role !== 'view' ? '<button class="link" data-act="edit">编辑</button>' : ''}
    ${item.role === 'owner' || (n.user === user && item.role === 'annotate') ? '<button class="link danger" data-act="delete">删除</button>' : ''}
    </div></div>`,
      )
      .join('') || '<p class="muted">暂无笔记</p>'
  marks()
  if (restore && $('#' + restore[0])) {
    $('#' + restore[0]).focus({ preventScroll: true })
    $('#' + restore[0]).setSelectionRange(restore[1], restore[2])
  }
}
function resetRect() {
  start = null
  selection = null
  boxes = []
  quote = ''
  color = 'gold'
  pick.hidden = $('#excerpt').hidden = true
  $('#selectText').classList.add('active')
  mode = ''
  $('#cancelRect').hidden = true
  paper.classList.remove('selecting')
  $('#ocr').classList.remove('active')
  $('#mark').classList.remove('active')
  if (form.kind.value === 'highlight') form.kind.value = 'note'
  marks()
}
for (const id of ['mark', 'ocr'])
  $('#' + id).onclick = () => {
    const previous = mode
    resetRect()
    if (previous === id) return
    mode = id
    $('#selectText').classList.remove('active')
    $('#' + id).classList.add('active')
    paper.classList.add('selecting')
    toast('请在页面上拖动框选')
  }
function point(event) {
  const r = paper.getBoundingClientRect()
  return [
    (event.clientX - r.left) / r.width,
    (event.clientY - r.top) / r.height,
  ].map((v) => Math.min(1, Math.max(0, v)))
}
$('#selectText').onclick = resetRect
function nearest([x, y], strict = false) {
  let best = strict ? 12 : Infinity,
    index = -1
  const w = paper.clientWidth,
    h = paper.clientHeight
  chars.forEach(([, l, t, r, b], i) => {
    const d = Math.hypot(
      Math.max(0, l - x, x - r) * w,
      Math.max(0, t - y, y - b) * h * 2,
    )
    if (d < best) {
      best = d
      index = i
    }
  })
  return index
}
function selectRange(a, b) {
  const lines = []
  for (const [ch, x, y, r, t, i] of chars.slice(
    Math.min(a, b),
    Math.max(a, b) + 1,
  )) {
    let line = lines.at(-1)
    if (!line || line.i !== i) {
      line = { i, x, y, r, t, text: '' }
      lines.push(line)
    }
    line.text += ch
    line.x = Math.min(line.x, x)
    line.y = Math.min(line.y, y)
    line.r = Math.max(line.r, r)
    line.t = Math.max(line.t, t)
  }
  quote = lines
    .map((l) => l.text)
    .join('\n')
    .trim()
  boxes = lines
    .map((l) => [l.x, l.y, l.r - l.x, l.t - l.y])
    .filter((r) => Math.min(...r.slice(2)) >= 0.002)
  selection = boxes[0]
}
function popup(e) {
  pick.hidden = false
  pick.style.left =
    Math.max(
      6,
      Math.min(
        innerWidth - pick.offsetWidth - 6,
        e.clientX - pick.offsetWidth / 2,
      ),
    ) + 'px'
  pick.style.top = (e.clientY < 80 ? e.clientY + 20 : e.clientY - 66) + 'px'
}
function compose() {
  pick.hidden = true
  focusMode(false)
  $('#cancelRect').hidden = false
  $('#excerpt').textContent = quote || '第 ' + page + ' 页 · 框选区域'
  $('#excerpt').hidden = false
  form.kind.value = 'comment'
  form.body.focus()
}
async function postNote(data) {
  const saved = await api(base + '/notes', 'POST', data)
  active = saved.id
  $('#filter').value = ''
  resetRect()
  await sync()
  $('#n' + active)?.scrollIntoView({ block: 'nearest' })
}
pick.onclick = async (e) => {
  if (!selection) return
  if (e.target.id === 'copyText') {
    await navigator.clipboard.writeText(quote)
    toast('已复制原文')
    resetRect()
  } else if (e.target.id === 'discuss') compose()
  else if (e.target.dataset.color) {
    pick.hidden = true
    await postNote({
      page,
      kind: 'highlight',
      body: quote || '区域高亮',
      rect: selection,
      boxes,
      quote,
      color: e.target.dataset.color,
    })
  }
}
document.addEventListener('copy', (e) => {
  if (
    quote &&
    !e.target.matches('input,textarea') &&
    !window.getSelection().toString()
  ) {
    e.clipboardData.setData('text/plain', quote)
    e.preventDefault()
  }
})
$('#viewport').addEventListener('scroll', () => {
  if (!pick.hidden) resetRect()
})
paper.onpointerdown = (e) => {
  if (!page || loading || e.button !== 0) return
  if (!mode && selection && !$('#excerpt').hidden && form.body.value.trim()) {
    toast('请先保存批注或取消选区')
    return
  }
  if (!mode && (selection || start)) resetRect()
  const p = point(e)
  const index = mode ? -1 : nearest(p, true)
  const note = mode ? 0 : +e.target.dataset.note
  if (!mode && index < 0 && !note) return
  start = { p, index, note, x: e.clientX, y: e.clientY }
  if (document.activeElement.matches('input,textarea'))
    document.activeElement.blur()
  paper.setPointerCapture(e.pointerId)
}
paper.onpointermove = (e) => {
  if (!start) return
  const [x, y] = point(e)
  if (!mode) {
    if (
      start.index < 0 ||
      Math.hypot(e.clientX - start.x, e.clientY - start.y) < 2
    )
      return
    selectRange(start.index, nearest([x, y]))
  } else {
    const [l, t] = start.p
    selection = [
      Math.min(x, l),
      Math.min(y, t),
      Math.abs(x - l),
      Math.abs(y - t),
    ]
  }
  marks()
}
paper.onpointercancel = () => {
  if (start) resetRect()
}
paper.onpointerup = async (e) => {
  if (!start) return
  paper.onpointermove(e)
  const { note, index } = start
  start = null
  if (!selection && note) {
    focusMode(false)
    active = note
    $('#filter').value = ''
    renderNotes()
    $('#n' + note)?.scrollIntoView({ block: 'center' })
    return
  }
  if (!selection && index >= 0 && !note) selectRange(index, index)
  if (
    !selection ||
    Math.min(...selection.slice(2)) < 0.002 ||
    (!mode && !quote)
  )
    return resetRect()
  if (quote.length > 8000 || boxes.length > 500) {
    resetRect()
    return toast('请分段选择原文')
  }
  const rect = selection
  if (mode === 'ocr') {
    const sourcePage = page
    resetRect()
    toast('正在本机识别选区…')
    const result = await api(base + '/extract', 'POST', {
      page,
      rect,
      ocr: true,
    })
    if (sourcePage !== page || selection) return
    if (!result.text) return toast('未识别到文字，请扩大选区再试')
    sheet(
      '识别结果 · 可校对',
      '<textarea id="recognized" rows="7" maxlength="8000">' +
        esc(result.text) +
        '</textarea><div class="row"><button id="copyOCR">复制</button>' +
        (item.role === 'view'
          ? ''
          : '<button class="primary" id="useOCR">引用并评论</button>') +
        '</div>',
    )
    $('#copyOCR').onclick = async () => {
      await navigator.clipboard.writeText($('#recognized').value)
      toast('已复制')
    }
    if ($('#useOCR'))
      $('#useOCR').onclick = () => {
        quote = $('#recognized').value.trim()
        selection = rect
        boxes = []
        $('#modal').close()
        marks()
        compose()
      }
    return
  }
  mode = ''
  paper.classList.remove('selecting')
  $('#mark').classList.remove('active')
  $('#selectText').classList.add('active')
  $('#copyText').hidden = !quote
  marks()
  popup(e)
}
$('#cancelRect').onclick = resetRect
form.onsubmit = async (e) => {
  e.preventDefault()
  if (form.kind.value === 'highlight' && !selection)
    return toast('请先拖选文字或框选区域')
  const button = form.querySelector('.primary')
  button.disabled = true
  try {
    await postNote({
      quote,
      boxes,
      color,
      body: form.body.value,
      kind: form.kind.value,
      page,
      rect: selection,
    })
    form.reset()
  } finally {
    button.disabled = false
  }
}
$('#noteList').onclick = async (e) => {
  if (e.target.dataset.page) {
    const id = +e.target.closest('.note').dataset.id
    const target = +e.target.dataset.page
    if (page === target) remember()
    else await openPage(target)
    if (page !== target) return
    active = id
    renderNotes()
    $('.box.current')?.scrollIntoView({ block: 'center', inline: 'center' })
    return
  }
  const act = e.target.dataset.act
  if (!act) return
  const note = notes.find((n) => n.id === +e.target.closest('.note').dataset.id)
  const url = base + '/notes/' + note.id
  if (act === 'cancelReply') {
    replyDrafts.delete(note.id)
    renderNotes()
    return
  }
  if (act === 'reply') {
    if (!replyDrafts.has(note.id)) {
      replyDrafts.set(note.id, '')
      renderNotes()
      $('#r' + note.id).focus()
      return
    }
    const body = replyDrafts.get(note.id).trim()
    if (!body) return toast('请填写回复')
    e.target.disabled = true
    try {
      await api(url + '/thread', 'POST', { body })
    } finally {
      e.target.disabled = false
    }
    replyDrafts.delete(note.id)
  }
  if (act === 'resolve')
    await api(url + '/thread', 'POST', { done: !note.done })
  if (act === 'delete' && confirm('删除这条批注及其全部回复？'))
    await api(url, 'DELETE')
  if (act === 'edit') {
    const body = prompt('编辑笔记', note.body)
    if (body !== null) await api(url, 'PATCH', { body })
  }
  sync()
}
$('#noteList').oninput = (e) => {
  if (e.target.matches('.replyBox'))
    replyDrafts.set(+e.target.closest('.note').dataset.id, e.target.value)
}
$('#export').onclick = () => {
  if (!notes.length) return toast('暂无笔记')
  const data = notes
    .map(
      (n) =>
        `第 ${n.page} 页 · ${kinds[n.kind]} · ${n.name}${n.done ? ' · 已解决' : ''}\n${n.quote && n.quote !== n.body ? '「' + n.quote + '」\n' : ''}${n.body}${n.replies.map((r) => '\n  ↳ ' + r.name + '：' + r.body).join('')}`,
    )
    .join('\n\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(
    new Blob([item.title + '\n\n' + data], {
      type: 'text/plain;charset=utf-8',
    }),
  )
  a.download = 'DocuNest-' + doc + '.txt'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
$('#find').onsubmit = async (e) => {
  e.preventDefault()
  const q = e.target.q.value
  const hits = await api(base + '/find?q=' + encodeURIComponent(q))
  $('#hits').innerHTML =
    hits
      .map(
        (h) =>
          `<button data-page="${h.page}">P${h.page} · ${esc(h.excerpt)}</button>`,
      )
      .join('') || (q ? '未找到结果' : '')
}
$('#hits').onclick = (e) => {
  if (e.target.dataset.page) openPage(+e.target.dataset.page)
}
$('#filter').onchange = renderNotes
$('#prev').onclick = () => openPage(page - 1)
$('#next').onclick = () => openPage(page + 1)
$('#page').onchange = (e) => openPage(+e.target.value)
$('#page').onkeydown = (e) => {
  if (e.key === 'Enter') {
    e.preventDefault()
    e.target.blur()
  }
}
const viewport = $('#viewport')
const past = [],
  future = []
const steps = [
  25, 33, 50, 67, 75, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400,
]
let sizing = 'auto',
  bounds = null,
  lastWidth = 0
const libraryLink = $('.toolbar .return')
libraryLink.textContent = '← 返回文献库'
libraryLink.href = '/#return'
libraryLink.onclick = (e) => {
  if (
    (form.body.value.trim() ||
      [...replyDrafts.values()].some((s) => s.trim())) &&
    !confirm('还有未保存的内容，仍要返回文献库吗？')
  )
    e.preventDefault()
}
$('.controls').insertAdjacentHTML(
  'afterbegin',
  '<span class="group"><button id="backPos" disabled>↶ 回退</button><button id="forwardPos" disabled aria-label="前进">↷</button></span>',
)
$('#fit').outerHTML =
  '<select id="scale" aria-label="缩放比例"><option value="auto">自动</option><option value="width">适宽</option><option value="page">整页</option>' +
  steps.map((n) => '<option value="' + n + '">' + n + '%</option>').join('') +
  '</select>'
const scale = $('#scale')
function locationNow() {
  return {
    page,
    sizing,
    active,
    x: viewport.scrollLeft / paper.offsetWidth,
    y: viewport.scrollTop / paper.offsetHeight,
  }
}
function updateHistory() {
  for (const [button, stack, label] of [
    [$('#backPos'), past, '回退'],
    [$('#forwardPos'), future, '前进'],
  ]) {
    const last = stack.at(-1)
    button.disabled = !last
    button.title = last
      ? label + '至第 ' + last.page + ' 页的阅读位置'
      : '暂无可' + label + '的位置'
  }
}
function remember(pos = locationNow()) {
  if (!pos.page) return
  past.push(pos)
  if (past.length > 100) past.shift()
  future.length = 0
  updateHistory()
}
async function travel(from, to) {
  if (loading || !from.length) return
  const dest = from.at(-1),
    current = locationNow()
  if (dest.page !== page) await openPage(dest.page, false, true)
  if (page !== dest.page) return
  from.pop()
  to.push(current)
  sizing = dest.sizing
  active = dest.active
  renderNotes()
  layout()
  viewport.scrollTo(dest.x * paper.offsetWidth, dest.y * paper.offsetHeight)
  updateHistory()
}
$('#backPos').onclick = () => travel(past, future)
$('#forwardPos').onclick = () => travel(future, past)

function tableBounds() {
  if (!/\.xlsx?$/i.test(item.filename) || !chars.length) return null
  let left = 1,
    right = 0
  for (const [ch, x, , r] of chars) {
    if (!ch.trim()) continue
    left = Math.min(left, x)
    right = Math.max(right, r)
  }
  return right - left > 0.36 ? { left, right } : null
}
function layout(keepCenter = false) {
  if (!page || !image.naturalWidth) return
  const width = viewport.clientWidth,
    height = viewport.clientHeight
  const w = width - 32,
    h = height - 32
  if (w <= 0 || h <= 0) return
  const rect = paper.getBoundingClientRect(),
    frame = viewport.getBoundingClientRect()
  const cx = (frame.left + width / 2 - rect.left) / rect.width
  const cy = (frame.top + height / 2 - rect.top) / rect.height
  const ratio = image.naturalWidth / image.naturalHeight
  const table = sizing === 'auto' && bounds
  let pixels = w
  if (table) pixels = w / Math.min(1, table.right - table.left + 0.018)
  else if (sizing === 'page') pixels = Math.min(w, h * ratio)
  else if (sizing === 'auto') pixels = ratio < 1 ? Math.min(w, 1080) : w
  else if (sizing !== 'width') pixels = (w * Number(sizing)) / 100
  pixels = Math.round(pixels)
  paper.style.width = pixels + 'px'
  zoom = Math.round((100 * pixels) / w)
  scale.value = sizing
  for (const [value, label] of [
    ['auto', '自动'],
    ['width', '适宽'],
    ['page', '整页'],
  ]) {
    scale.querySelector('[value="' + value + '"]').textContent =
      label + (sizing === value ? ' ' + zoom + '%' : '')
  }
  scale.title = '100% 为适宽。自动模式下表格按正文宽度显示'
  $('#minus').disabled = zoom <= steps[0]
  $('#plus').disabled = zoom >= steps.at(-1)
  const x = table ? (table.left + table.right) / 2 : 0.5
  viewport.scrollLeft = (keepCenter ? cx : x) * pixels + 16 - width / 2
  if (keepCenter) viewport.scrollTop = cy * paper.offsetHeight + 16 - height / 2
  lastWidth = width
}
function resize(value) {
  if (!page || loading || !value || sizing === String(value)) {
    scale.value = sizing
    return
  }
  remember()
  sizing = String(value)
  layout(!['width', 'auto', 'page'].includes(sizing))
  if (sizing === 'page') viewport.scrollTop = 0
}
$('#minus').onclick = () => resize(steps.filter((n) => n < zoom).at(-1))
$('#plus').onclick = () => resize(steps.find((n) => n > zoom))
scale.onchange = () => resize(scale.value)
new ResizeObserver(() => {
  if (!page || loading) return
  if (viewport.clientWidth !== lastWidth || sizing === 'page') {
    const y = viewport.scrollTop / paper.offsetHeight
    layout()
    viewport.scrollTop = y * paper.offsetHeight
  }
}).observe(viewport)
$('#graph').onclick = () => graph(doc)
$('#ai').onclick = () => assistant(doc)
document.onkeydown = (e) => {
  if (e.key === 'Escape') {
    resetRect()
    focusMode(false)
  }
  if (!item || $('dialog[open]') || e.target.matches('textarea,input,select'))
    return
  if (preferences.shortcuts === false) return
  if (e.key === 'ArrowRight') openPage(page + 1)
  if (e.key === 'ArrowLeft') openPage(page - 1)
}
async function init() {
  item = await api(base)
  preferences = (await api('/api/me')).prefs
  applyPrefs(preferences)
  sizing = preferences.scale || 'auto'
  if (preferences.focus) focusMode(true)
  $('#docTitle').textContent = item.title
  $('#total').textContent = '/ ' + item.pages
  $('#page').max = item.pages
  $('#role').textContent = roles[item.role]
  $('#mark').hidden = form.hidden = item.role === 'view'
  for (const b of pick.querySelectorAll('[data-color],#discuss'))
    b.hidden = item.role === 'view'
  const params = new URLSearchParams(location.search)
  const jump = Number(params.get('page'))
  const initial =
    Number.isInteger(jump) && jump > 0 && jump <= item.pages ? jump : item.page
  if (initial !== item.page)
    remember({ page: item.page, sizing, active: 0, x: 0, y: 0 })
  await openPage(initial, true)
  renderNotes()
  await sync()
  const target = Number(params.get('note'))
  if (notes.some((n) => n.id === target)) {
    focusMode(false)
    active = target
    renderNotes()
    $('#n' + active)?.scrollIntoView({ block: 'center' })
    $('.box.current')?.scrollIntoView({ block: 'center' })
  }
  if (jump) history.replaceState(null, '', location.pathname)
  readerTools()
  setInterval(sync, 5000)
  document.addEventListener('visibilitychange', sync)
}
init().catch((error) => {
  $('#app').innerHTML =
    `<section class="center"><div><p>${esc(error.message)}</p><a href="/">返回文献库</a></div></section>`
})

function focusMode(on) {
  document.body.classList.toggle('focused', on)
  $('#focus').textContent = on ? '显示笔记' : '专注阅读'
  $('#focus').setAttribute('aria-pressed', String(on))
}
$('#focus').onclick = () =>
  focusMode(!document.body.classList.contains('focused'))
function readerTools() {
  $('#ocr').insertAdjacentHTML(
    'afterend',
    '<button id="bookmarks">☆ 书签</button>',
  )
  $('#bookmarks').onclick = async () => {
    const entries = (await api('/api/bookmarks')).filter((m) => m.doc === doc)
    const existing = entries.find((m) => m.page === page)
    sheet(
      '本篇书签',
      '<form id="bookmarkForm"><label>第 ' +
        page +
        ' 页<input name="label" maxlength="100" value="' +
        esc(existing?.label || '') +
        '" placeholder="书签名称（选填）"></label><button class="primary">' +
        (existing ? '更新' : '添加') +
        '书签</button></form>' +
        entries
          .map(
            (m) =>
              '<div class="entryRow"><button class="link wrap" data-jump="' +
              m.page +
              '">第 ' +
              m.page +
              ' 页 · ' +
              esc(m.label) +
              '</button><button data-dropmark="' +
              m.page +
              '">移除</button></div>',
          )
          .join(''),
    )
    $('#bookmarkForm').onsubmit = async (ev) => {
      ev.preventDefault()
      await api('/api/bookmarks', 'POST', {
        doc,
        page,
        label: ev.target.elements.label.value,
      })
      $('#modal').close()
      toast('书签已保存')
    }
    document.querySelectorAll('[data-jump]').forEach(
      (b) =>
        (b.onclick = () => {
          $('#modal').close()
          openPage(+b.dataset.jump)
        }),
    )
    document.querySelectorAll('[data-dropmark]').forEach(
      (b) =>
        (b.onclick = async () => {
          await api('/api/bookmarks', 'POST', {
            doc,
            page: +b.dataset.dropmark,
            remove: true,
          })
          $('#bookmarks').click()
        }),
    )
  }
  if (item.role !== 'view') {
    let target = form.body
    document.addEventListener('focusin', (ev) => {
      if (ev.target.matches('.replyBox,#write textarea')) target = ev.target
    })
    form.body.insertAdjacentHTML(
      'beforebegin',
      '<button class="link" type="button" id="mention">@ 提及成员</button>',
    )
    $('#mention').onclick = async () => {
      const members = (await api(base + '/team')).filter(
        (m) => m.id !== user && m.role !== 'blocked',
      )
      sheet(
        '提及文献成员',
        members
          .map(
            (m) =>
              '<button data-at="' +
              m.id +
              '">@' +
              esc(m.name) +
              ' ' +
              esc(m.nick) +
              '</button>',
          )
          .join('') || '<p>尚无其他成员。请从文献库的分享菜单添加。</p>',
      )
      document.querySelectorAll('[data-at]').forEach(
        (b) =>
          (b.onclick = () => {
            $('#modal').close()
            if (!target.isConnected) target = form.body
            target.setRangeText(
              '@' + members.find((m) => m.id === +b.dataset.at).name + ' ',
              target.selectionStart,
              target.selectionEnd,
              'end',
            )
            target.dispatchEvent(new Event('input', { bubbles: true }))
            target.focus()
          }),
      )
    }
  }
  let last = Date.now()
  for (const evt of ['pointerdown', 'keydown', 'wheel', 'touchstart'])
    document.addEventListener(evt, () => (last = Date.now()), { passive: true })
  setInterval(() => {
    if (!document.hidden && document.hasFocus() && Date.now() - last < 120000)
      api('/api/pulse', 'POST', { doc }).catch(() => {})
  }, 15000)
}
