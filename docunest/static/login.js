import { api, toast, $, sheet, modal } from './shared.js'
let register = false
const form = $('#account')
$('#toggle').onclick = () => {
  register = !register
  $('#heading').textContent = register ? '创建本机账号' : '登录文献库'
  $('#explain').textContent = register
    ? '账号保存在当前 DocuNest 服务中。'
    : '首次使用，请先创建本机账号。'
  form.elements.password.autocomplete = register
    ? 'new-password'
    : 'current-password'
  $('#submit').textContent = register ? '注册并进入' : '登录'
  $('#toggle').textContent = register ? '已有账号，去登录' : '创建本机账号'
}
form.onsubmit = async (e) => {
  e.preventDefault()
  $('#submit').disabled = true
  try {
    await api(
      '/api/account/' + (register ? 'register' : 'login'),
      'POST',
      Object.fromEntries(new FormData(form)),
    )
    location.reload()
  } catch (error) {
    toast(error.message)
  } finally {
    $('#submit').disabled = false
  }
}
$('#forgot').onclick = () => {
  sheet(
    '重置本机密码',
    '<form id="resetAccount"><small>使用此前在账号与安全中生成的恢复码。成功后所有登录会话将退出。</small><label>用户名<input name="name" required></label><label>一次性恢复码<input type="password" name="code" required></label><label>新密码<input type="password" name="new" minlength="8" maxlength="256" required></label><button class="primary">重置密码</button></form>',
  )
  $('#resetAccount').onsubmit = async (ev) => {
    ev.preventDefault()
    await api(
      '/api/account/recover',
      'POST',
      Object.fromEntries(new FormData(ev.target)),
    )
    modal.close()
    if (register) $('#toggle').click()
    toast('密码已重置，请重新登录')
  }
}
