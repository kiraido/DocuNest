export const $ = (selector) => document.querySelector(selector)
export const escape = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (char) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        char
      ],
  )
export const date = (seconds) =>
  new Date(seconds * 1000).toLocaleDateString('zh-CN')
export const roles = { owner: '所有者', annotate: '可批注', view: '仅查看' }
let timer
export function toast(message) {
  clearTimeout(timer)
  ;(modal.open ? modal : document.body).append($('#toast'))
  $('#toast').textContent = message
  $('#toast').hidden = false
  timer = setTimeout(() => ($('#toast').hidden = true), 4500)
}
export async function api(url, method = 'GET', data, raw = false) {
  const headers = { 'X-DocuNest': '1' }
  let body = data
  if (data && !(data instanceof FormData)) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(data)
  }
  const response = await fetch(url, { method, headers, body })
  if (response.status === 401 && $('#app')) {
    location.reload()
    throw new Error('请重新登录')
  }
  if (response.ok && raw) return response
  const result = await response.json().catch(() => ({ error: '服务暂不可用' }))
  if (!response.ok) throw new Error(result.error || '操作失败')
  return result
}
export const modal = $('#modal')
export function sheet(title, html, wide = false) {
  $('#toast').hidden = true
  modal.scrollTop = 0
  modal.classList.toggle('wide', wide)
  $('#sheet').innerHTML =
    `<div class="row heading"><h2>${escape(title)}</h2><span class="spacer"></span><button class="link" id="close" aria-label="关闭">✕</button></div>${html}`
  $('#close').onclick = () => modal.close()
  if (!modal.open) modal.showModal()
}
window.addEventListener('unhandledrejection', (event) =>
  toast(event.reason?.message || '操作未完成'),
)
if ($('#logout'))
  $('#logout').onclick = async () => {
    await api('/api/account/logout', 'POST')
    location.href = '/'
  }
export function graph(doc) {
  sheet(
    '文献关联图谱',
    `<div class="graphFilters">
      <label>关联范围<select id="depth"><option value="1">单层网络</option><option value="2">双层网络</option></select></label>
      <label class="similarity">最低相似度 <output id="score" for="threshold">10%</output>
        <input id="threshold" type="range" min="1" max="100" value="10" aria-label="最低相似度">
      </label>
      <div class="perLayer"><label for="limit">每层上限</label>
        <div class="stepper"><button id="fewer" aria-label="减少篇数">−</button><input id="limit" type="number" min="1" max="20" value="8" inputmode="numeric"><span>篇</span><button id="more" aria-label="增加篇数">＋</button></div>
      </div>
    </div><div id="diagram" aria-label="关联文献网络"></div>
    <div class="relationSummary"><b id="matches">查找关联文献…</b><small>按作者、关键词和标题计算相似度。点击节点可阅读原文。</small></div>
    <div id="relations"></div>`,
    true,
  )
  let version = 0
  const canvas = $('#diagram')
  const slider = $('#threshold')
  const limit = $('#limit')
  function showScore() {
    $('#score').textContent = slider.value + '%'
    slider.style.setProperty(
      '--fill',
      ((Number(slider.value) - 1) / 99) * 100 + '%',
    )
    slider.setAttribute('aria-valuetext', slider.value + '%')
  }
  async function refresh() {
    if (canvas !== $('#diagram') || !modal.open) return
    const current = ++version
    limit.value = Math.min(
      20,
      Math.max(1, Math.round(limit.valueAsNumber || 1)),
    )
    $('#fewer').disabled = limit.value === '1'
    $('#more').disabled = limit.value === '20'
    showScore()
    const params = new URLSearchParams({
      depth: $('#depth').value,
      limit: $('#limit').value,
      threshold: $('#threshold').value,
    })
    const { nodes, links } = await api('/api/graph/' + doc + '?' + params)
    if (current !== version || canvas !== $('#diagram') || !modal.open) return
    const point = new Map()
    const depth = Math.max(...nodes.map((n) => n.layer))
    const height = depth === 2 ? 440 : 310
    const small = canvas.clientWidth < 560
    const width = small ? 480 : 760
    const dense = nodes.length > 9 || (depth === 2 && nodes.length > 6)
    const labels = new Map(nodes.map((n, i) => [n.id, i]))
    for (const layer of [0, 1, 2]) {
      const group = nodes.filter((n) => n.layer === layer)
      group.forEach((n, i) => {
        const angle = (2 * Math.PI * i) / group.length - 0.35
        const radius = layer / Math.max(1, depth)
        point.set(n.id, {
          x: width / 2 + Math.cos(angle) * radius * (small ? 202 : 275),
          y: height / 2 + Math.sin(angle) * radius * (height / 2 - 46),
          title: n.title,
        })
      })
    }
    const lines = links
      .map((l) => {
        const a = point.get(l.source),
          b = point.get(l.target)
        return `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="#90afe6" stroke-width="${1 + l.score / 40}"/>`
      })
      .join('')
    const dots = nodes
      .map((n) => {
        const { x, y } = point.get(n.id)
        const title =
          n.title.length > 12
            ? n.title.slice(0, 6) + '…' + n.title.slice(-5)
            : n.title
        const fill = ['#193d87', '#2c65d7', '#5979ad'][n.layer]
        return `<a data-vertex="${n.id}" href="/read/${n.id}"><title>${escape(n.title)}</title>
        <circle cx="${x}" cy="${y}" r="${n.layer ? (small && nodes.length < 19 ? 19 : 14) : small ? 26 : 21}" fill="${fill}" stroke="white" stroke-width="2"/>
        <text x="${x}" y="${y + (small ? 5 : 4)}" text-anchor="middle" fill="white" font-size="${small ? 16 : 12}">${labels.get(n.id) || '当前'}</text>
        ${dense || small ? '' : `<text x="${x}" class="graphLabel" y="${y + 34}" text-anchor="middle" font-size="13" fill="#183765" stroke="#f5f8ff" stroke-width="4" paint-order="stroke">${escape(title)}</text>`}</a>`
      })
      .join('')
    $('#diagram').innerHTML =
      `<svg viewBox="0 0 ${width} ${height}">${lines}${dots}</svg>`
    $('#matches').textContent = '关联文献 · ' + links.length
    $('#relations').innerHTML =
      links
        .map(
          (l) =>
            `<a class="relItem" data-target="${l.target}" href="/read/${l.target}">
        <span class="relScore">${l.score}%</span>
        <span class="relInfo"><strong>${escape(point.get(l.target).title)}</strong>
        <small>${escape(l.common.join(' · '))}</small></span>
        <span class="relPath">${labels.get(l.source) || '当前'} → ${labels.get(l.target)}</span>
      </a>`,
        )
        .join('') ||
      '<p class="muted">未找到关联文献，试试降低相似度或补充关键词。</p>'
    for (const row of document.querySelectorAll('.relItem')) {
      const node = canvas.querySelector(
        '[data-vertex="' + row.dataset.target + '"]',
      )
      for (const el of [node, row]) {
        el.onmouseenter = el.onfocus = () => {
          node.classList.add('lit')
          row.classList.add('lit')
        }
        el.onmouseleave = el.onblur = () => {
          node.classList.remove('lit')
          row.classList.remove('lit')
        }
      }
    }
  }
  let timer
  slider.oninput = () => {
    showScore()
    version++
    clearTimeout(timer)
    timer = setTimeout(refresh, 130)
  }
  slider.onchange = () => {
    clearTimeout(timer)
    refresh()
  }
  $('#depth').onchange = limit.onchange = refresh
  $('#fewer').onclick = () => {
    limit.stepDown()
    refresh()
  }
  $('#more').onclick = () => {
    limit.stepUp()
    refresh()
  }
  const breakpoint = matchMedia('(max-width:660px)')
  const repaint = () => {
    if (canvas === $('#diagram')) refresh()
  }
  breakpoint.addEventListener('change', repaint)
  modal.addEventListener(
    'close',
    () => {
      clearTimeout(timer)
      breakpoint.removeEventListener('change', repaint)
    },
    { once: true },
  )
  refresh()
}

export async function assistant(id) {
  const model = await api('/api/me')
  if (!model.connected) {
    sheet(
      'AI 文献助手',
      '<h3>尚未连接模型</h3><p>配置后可生成文献摘要、对比研究或分析最近的阅读记录。</p><p>请到文献库右上角的个人中心，打开「AI 模型」填写接口和模型名称。</p><small>当前未发送文献内容。全文检索和关联图谱均可离线使用。</small>',
    )
    return
  }
  const docs = await api('/api/docs')
  sheet(
    'AI 文献助手',
    `<form id="ask">
    <label>选择文献（最多 5 篇）</label>
    <div class="choices">${docs.map((d) => `<label><input type="checkbox" name="docs" value="${d.id}" ${d.id === id ? 'checked' : ''}> ${escape(d.title)}</label>`).join('') || '暂未导入文献'}</div>
    <div class="row"><button type="button" id="summary">摘要与要点</button><button type="button" id="compare">对比研究</button><button type="button" id="recent">近 7 天阅读分析</button></div>
    <textarea name="question" rows="3" maxlength="2000" required placeholder="输入想了解的问题"></textarea>
    <label><input type="checkbox" name="consent" required> 同意将本次问题、所选标题、摘要和原文片段发送至 ${escape(model.target)}</label>
    <label><input type="checkbox" name="save"> 在本机保留此次问答，可在个人中心查看</label>
    <button class="primary">发送</button></form><div id="answer"></div>`,
  )
  const form = $('#ask'),
    out = $('#answer')
  $('#summary').onclick = () =>
    (form.question.value = '请分篇提炼核心问题、方法、结论和局限。')
  $('#compare').onclick = () =>
    (form.question.value =
      '比较这些材料的共识、分歧，以及哪些证据值得进一步核实。')
  $('#recent').onclick = async () => {
    const visits = (await api('/api/history?days=7')).slice(0, 5)
    if (!visits.length) return toast('最近 7 天尚无阅读记录')
    form
      .querySelectorAll('[name=docs]')
      .forEach((i) => (i.checked = visits.some((v) => v.doc === +i.value)))
    form.question.value =
      '分析本周最近阅读的主题和下一步方向：' +
      visits.map((v) => v.title + '（打开 ' + v.times + ' 次）').join('、')
  }
  form.onsubmit = async (e) => {
    e.preventDefault()
    const submit = form.querySelector('.primary')
    const data = new FormData(form)
    submit.disabled = true
    out.textContent = '正在生成…'
    try {
      const response = await api(
        '/api/ask',
        'POST',
        {
          question: data.get('question'),
          docs: data.getAll('docs').map(Number),
          consent: data.has('consent'),
          save: data.has('save'),
          revision: model.revision,
        },
        true,
      )
      out.textContent = ''
      const reader = response.body
        .pipeThrough(new TextDecoderStream())
        .getReader()
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        out.textContent += value
      }
      if (!out.textContent) out.textContent = '模型没有返回文本。'
    } catch (error) {
      out.textContent = error.message
    } finally {
      submit.disabled = false
      form.consent.checked = false
    }
  }
}
