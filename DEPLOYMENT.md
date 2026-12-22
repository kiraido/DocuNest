# DocuNest 部署与维护

适用于单机、本地浏览器使用。下列命令都从仓库根目录运行。首次安装需要网络下载 Python 包，日常导入、阅读、搜索和本机 OCR 均可在本地完成。

## 1. 安装基础环境

使用 64 位 Python 3.11 或 3.12，带 pip 和支持 FTS5、trigram 的 SQLite。前端无需构建。请将代码放在当前用户可写的目录。通过 Git 克隆或解压源码后，确认当前目录包含 `run.py` 和 `requirements.txt`。

### Windows

最简方式是双击 `start.cmd`。首次启动会创建 `.venv` 并安装核心依赖。也可以在 PowerShell 中逐步执行以下命令，不需要激活脚本。

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe run.py
```

如需桌面快捷方式，可为 `start.cmd` 创建快捷方式。也可将快捷方式指向虚拟环境中的 `python.exe`，以带引号的 `desktop.py` 绝对路径为参数，设置项目根目录为起始位置，选择 `DocuNest.ico` 作为图标。此桌面入口固定使用本机 18623 端口，重复打开时会复用已有的 DocuNest 服务。自定义端口请用 `run.py` 或 `start.cmd`。

### macOS 和 Linux

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
python run.py
```

在浏览器打开 [本机工作台](http://127.0.0.1:18623/)。首次注册请先创建管理员账号，密码为 8 至 256 位。管理员可以停用后续注册的用户、管理备份和恢复整库。退出时在启动终端按 Ctrl+C，关闭浏览器不会停止服务。

## 2. 按需添加组件

| 组件 | 配置与验证 |
| --- | --- |
| PDF | 包含在基础依赖中。先导入一份有文本层的 PDF，试用搜索、拖选高亮和书签。 |
| Word、Excel、PowerPoint | 单独安装 [LibreOffice](https://www.libreoffice.org/download/download-libreoffice/)。Windows 会依次查找 `LibreOffice/program/soffice.exe`、PATH 内的 `soffice` 和 `C:\Program Files\LibreOffice\program\soffice.exe`。其他平台请让 `soffice` 在服务进程的 PATH 中可用。 |
| 中文排版 | 在系统中安装文档使用的字体，再重启应用。表格按打印设置转换，幻灯片按静态页面显示。原文件可从文献菜单下载。 |
| 图像取词 | 在运行应用的虚拟环境中安装 `rapidocr-onnxruntime==1.4.4`，重启并用「截图识字」框选图片。普通文本拖选无需 OCR。 |
| AI | 头像菜单 → AI 模型。填写支持流式输出的 OpenAI 兼容聊天完整地址和模型名称，按需输入密钥。自定义接口使用 HTTPS 或本机 HTTP。保存时留空会清除当前会话的个人密钥。 |

Windows 单独安装 OCR：

```powershell
.\.venv\Scripts\python.exe -m pip install rapidocr-onnxruntime==1.4.4
```

导入单文件上限 50 MB，阅读副本支持 1 至 2,000 页，PDF 需未加密。Office 转换使用独立临时目录和 90 秒超时。请使用受信任的文件和保持更新的转换程序。

## 3. 配置和数据边界

程序读取启动进程的环境变量，不会自动加载 `.env`。未配置时使用下表默认值。

| 环境变量 | 默认值 | 作用 |
| --- | --- | --- |
| `DOCUNEST_DATA` | 项目下的 `data` | 数据目录。建议在首次启动前指定独立的绝对路径。更换路径不会自动移动旧数据。 |
| `DOCUNEST_PORT` | `18623` | 监听端口 |
| `DOCUNEST_OPEN` | `1` | 设置为 `0` 时不自动打开浏览器 |
| `DOCUNEST_BIND` | `127.0.0.1` | 仅监听本机，建议保留 |
| `DOCUNEST_HOSTS` | `localhost,127.0.0.1` | Flask 允许的主机名，逗号分隔 |
| `DOCUNEST_AI_URL`、`DOCUNEST_AI_MODEL` | 空 | 个人接口留空时使用的全局模型地址和名称 |
| `DOCUNEST_AI_KEY` | 空 | 可选全局密钥，由启动环境提供，勿写进代码、脚本或 Git |

例如在 PowerShell 中为新安装选择项目外的数据目录：

```powershell
$env:DOCUNEST_DATA = Join-Path $env:LOCALAPPDATA 'DocuNest\data'
.\.venv\Scripts\python.exe run.py
```

以上设置只对当前终端和子进程生效。之后每次启动要使用相同数据目录，包括通过快捷方式启动时。已有文献库请先执行下一节的备份步骤，再在停服状态下复制完整数据目录。

- 本机开放注册。分享链接适用于能访问同一服务的账号。可用同机的不同浏览器配置文件测试。直接成员权限优先于分享链接，仅查看者仍能下载原件。此部署未配置公网访问、邮件验证和跨设备同步。
- 个人模型密钥在当前登录会话的服务内存中使用，重启需重新填写。全局环境配置可供其他账号使用。每次发送前确认服务地址和材料范围。勾选保存历史后，问答会写入本地数据库。
- 数据目录内包含原件、阅读副本、登录信息、个人资料、笔记和授权。备份同样敏感。请勿将运行目录直接打包上传。提交前检查 `git diff --cached --name-only` 和 `git diff --cached`，特别留意自定义数据路径。

## 4. 备份、升级与恢复

1. 管理员打开「个人中心 → 存储与备份 → 立即备份」，确认列表出现新记录。自动备份在管理员每天首次打开文献库时触发，保留最近 7 份自动快照。手动备份和恢复前的安全快照另行保留。
2. 停止服务，复制完整数据目录到独立磁盘，保留当前可运行的源码版本。数据文件为 `library.sqlite3`，同目录下可能有 SQLite 的 WAL 和 SHM 文件。不要在运行中只复制主数据库文件。数据库及备份未做文件级加密。
3. 更新源码，保留数据目录和选定的环境变量。按安装步骤重新执行 `pip install -r requirements.txt`，启动后程序会创建缺少的表。检查登录、文献数量、原件下载、笔记及上次阅读位置。
4. 应用内整库恢复需管理员当前密码，操作前会生成安全快照。恢复影响所有用户并使登录会话失效，恢复后使用快照对应的密码重新登录。若应用无法启动，停服后保留故障目录，再使用匹配的旧代码和完整数据目录副本回滚。

## 5. 验收与排错

```powershell
.\.venv\Scripts\python.exe -m pip check
.\.venv\Scripts\python.exe -m pip install pytest
.\.venv\Scripts\python.exe -m pytest tests -q
```

其他平台激活虚拟环境后用 `python` 替换解释器路径。测试使用临时数据库、生成的 PDF 和模拟模型响应，不需要真实账号或 API 密钥。Office、OCR 和浏览器交互建议在独立测试库中分别验证。

| 现象 | 检查 |
| --- | --- |
| 找不到旧文献 | 确认登录账号、启动目录和 `DOCUNEST_DATA` 与此前一致，先定位旧库再做恢复。 |
| 端口占用 | 先访问本机地址确认是否已经运行。需要第二个独立实例时指定不同端口及不同数据目录。 |
| 找不到 FTS5 或 trigram | 更换含完整 SQLite 支持的 Python 环境，再重建虚拟环境。 |
| Office 导入失败 | 确认 LibreOffice 路径、可用字体、文件加密状态和临时目录写权限。 |
| 看不到新界面 | 重启旧进程，确认访问的端口正确，并强制刷新页面。 |
