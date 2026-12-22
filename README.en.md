<p align="center">
  <img src="docunest/static/mark.svg" alt="" width="68" height="68">
</p>
<h1 align="center">DocuNest</h1>
<p align="center"><strong>A local library for reading and reviewing documents together</strong><br>
Keep PDFs and Office files in one place. Highlight a passage, discuss it in context, and find it again.</p>
<p align="center"><a href="README.md">简体中文</a> · <strong>English</strong></p>
<p align="center">
  <a href="#features">Features</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#walkthrough">Walkthrough</a> ·
  <a href="#optional-components">Optional components</a> ·
  <a href="#data-and-backups">Backups</a> ·
  <a href="LICENSE">AGPLv3</a>
</p>

![DocuNest library with a reading progress banner, full-text search and document cards with covers and tags](docs/screenshots/library.png)

<p align="center"><sub>Live application screenshots with fictional documents, sample data and temporary accounts. A new library starts empty.</sub></p>

## Features

DocuNest is an open-source project for learning and prototyping document workflows. It runs on your computer, opens in a browser and stores documents and notes in SQLite. PDF reading, search, annotations and relationship graphs work without an AI service.

**The interface is in Simplified Chinese.** This guide includes the labels you’ll see on screen.

| Goal | What you can do |
| --- | --- |
| Organize a collection | Import in batches, detect duplicate files, put a document in several folders and restore deleted items from the trash. |
| Find a passage | Search filenames, titles, authors, keywords, text, notes and replies. Narrow results by format or date. |
| Read and annotate | Highlight in four colors, mark a chart, extract text from part of a scan, add bookmarks or export notes. Hide the sidebar for focused reading. |
| Review together | Assign permissions, create expiring links, reply to a passage, mention a reader, resolve a thread or reopen it. |
| Explore your library | Follow related documents, view a library graph and track opens and estimated reading time. |
| Compare sources | Optionally connect an AI endpoint to ask questions, summarize or compare up to five documents. |

## Quick start

Use **64-bit Python 3.11 or 3.12** with pip and SQLite supporting FTS5 and the trigram tokenizer. The first install downloads dependencies. No separate database server or front-end build is required.

### Windows

1. [Download the source ZIP](https://github.com/kiraido/DocuNest/archive/refs/heads/main.zip) and extract it to a writable folder.
2. Double-click **`start.cmd`**. It creates `.venv` and installs the core packages on first use. Keep the terminal open.
3. Your browser opens the [local library](http://127.0.0.1:18623/). Choose **创建本机账号** (Create local account) and set a password of at least eight characters.

### macOS and Linux

```sh
git clone https://github.com/kiraido/DocuNest.git
cd DocuNest
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
python run.py
```

Open the [local library](http://127.0.0.1:18623/) and create an account. On all platforms, closing the browser leaves the server running. Press <kbd>Ctrl</kbd> + <kbd>C</kbd> in the terminal to stop it.

> [!IMPORTANT]
> The first registered user becomes the local administrator. Under **Avatar → 账号与安全** (Account and security), generate a one-time recovery code and keep it offline. Registration is open on the local instance. The server listens on `127.0.0.1` by default. Keep this configuration off the public internet.

## Walkthrough

### 1. Import and find a document

Start with a PDF that has selectable text. Drop it onto **全部文献** (All documents), or click **导入文献** (Import) to choose several files. Open **••• → 编辑信息** (Edit details) on a card to fill in authors and keywords. Try giving two documents a shared keyword such as “walking” to see the connection later.

Press <kbd>Ctrl</kbd> + <kbd>K</kbd> to search for a phrase, or click a keyword on a card. Click the star to save a favorite and the title to start reading. Use **继续阅读** (Resume) on the home page to return to your last page.

| Format | Requires | Reading experience |
| --- | --- | --- |
| PDF | Core packages | Open unencrypted files directly. Select text if the PDF includes a text layer. |
| Word · DOC, DOCX | LibreOffice | Read a PDF copy. Installed fonts affect layout. |
| Excel · XLS, XLSX | LibreOffice | Print areas and page breaks affect conversion. Auto zoom accounts for table width. |
| PowerPoint · PPT, PPTX | LibreOffice | Read static slide pages and keep the original presentation. |

Each file can be up to **50 MB**, with up to **2,000 pages** in the reading copy. Office conversion runs locally. Download the original from the reader. If a file is flagged as a duplicate, check the trash as well as the library.

### 2. Ask a question beside a passage

![A highlighted canopy coverage figure in a sample report, with a question and reply in the reader sidebar](docs/screenshots/reader.png)

In this example, a reader highlights “78% tree canopy coverage” and asks whether that means the path stays shaded all day. The reply stays with the question and the quoted text.

- **Text** — Drag across a passage. Choose a color to highlight it immediately, or select **写评论** (Comment), type a question and click **保存** (Save). Click the annotation’s page number to return to the passage.
- **Charts and scans** — Choose **框选区域** (Mark area) to outline a chart. With OCR installed, choose **截图识字** (Recognize text), draw a box, correct the result and click **引用并评论** (Quote and comment).
- **Navigation** — Use <kbd>←</kbd> / <kbd>→</kbd> or enter a page number. **回退** (Back) and the forward arrow restore your position and zoom. Press <kbd>Esc</kbd> to leave focus mode.

### 3. Invite a reviewer

Use another browser profile on the same computer to create a second account. As the document owner, open **分享 → 成员权限** (Share → Member permissions). Enter the reviewer’s login name, select **可批注** (Can annotate) and click **设置权限** (Set permissions). The reviewer can open **协作文献** (Shared documents) and reply. Mention a member with `@username` and follow up in **待处理讨论** (Open discussions).

> [!NOTE]
> Every authorized reader can see the notes on a shared document. **仅查看** (View only) still allows downloading the original. Direct permissions take precedence over links. Revoking a link leaves direct permissions and downloaded copies intact. By default, links work only on the same computer and instance.

### 4. Retrieve a note or bookmark

Choose **书签** (Bookmarks) and give the page a searchable name. Open **我的笔记与书签** (My notes and bookmarks) in the library. Search for a keyword such as “canopy” and click a document title and page number to revisit the passage. Use **导出筛选结果** (Export filtered results) to save a TXT file, or export notes for one document from the reader.

<p align="center"><img src="docs/screenshots/journal.png" width="680" alt="Searchable bookmarks, excerpts, questions and replies across multiple documents"></p>

### 5. Follow related documents

Open **关联图谱** (Related documents). Hover over a node to find its match in the list, then click to read it. Raise the minimum similarity to narrow results or switch to two layers to explore further. Each layer can show 1–20 documents.

<p align="center"><img src="docs/screenshots/graph.png" width="560" alt="A graph centered on a walking comfort study with six related documents ranked by similarity"></p>

The pocket park study ranks first because it shares an author and keywords with the walking study. Scores measure overlap in authors, keywords and titles. They do not establish citations or research quality. The sidebar’s **知识图谱** (Library graph) connects up to 60 accessible documents by shared authors or tags.

<details>
<summary><strong>More controls · Preferences, sharing and statistics</strong></summary>

- **Profile** — Click your avatar to edit your nickname and bio, preview an image (PNG or JPEG, up to 2 MB) or manage sessions. Changing your password invalidates other sessions and the old recovery code. Reading preferences control zoom, focus mode and shortcuts.
- **Search and organization** — Body searches use FTS5 for three or more characters and substring matching for shorter queries. Moving a document to the trash suspends sharing. Restoring it reactivates any valid shares. Permanent deletion removes the file, notes and shares.
- **People and links** — Owners can create expiring or permanent links. The highest permission among valid links applies. Choose **仅按链接授权** (Links only) to remove a direct grant or **禁止访问** (Block) to prevent link access as well. The thread starter or document owner can resolve or reopen a discussion. Deleting an annotation also deletes its replies.
- **Reading statistics** — Review the last 1, 3, 7 or 30 days. Reloading the reader counts as another open. Reading time is estimated from foreground activity every 15 seconds and pauses after two idle minutes.

</details>

## Optional components

<details>
<summary><strong>Office conversion and local OCR</strong></summary>

Install [LibreOffice](https://www.libreoffice.org/download/download-libreoffice/) and make sure `soffice` is on your PATH. On Windows the app also checks `LibreOffice/program/soffice.exe` inside the project and the standard installation directory. Install the fonts used by your documents and restart DocuNest.

For OCR, run the appropriate command from the project root and restart. OCR runs on the region you select. It does not automatically index entire scanned documents.

```powershell
# Windows
.\.venv\Scripts\python.exe -m pip install rapidocr-onnxruntime==1.4.4
```

```sh
# macOS / Linux
.venv/bin/python -m pip install rapidocr-onnxruntime==1.4.4
```

</details>

<details>
<summary><strong>AI assistant and what leaves your computer</strong></summary>

AI is off by default. Under **Avatar → AI 模型设置** (AI model settings), enter the full URL of a streaming OpenAI-compatible chat endpoint, a model name and an API key if required. Personal keys are held in server memory for the session. Re-enter them after a restart. For global settings, use `DOCUNEST_AI_URL`, `DOCUNEST_AI_MODEL` and optionally `DOCUNEST_AI_KEY` in the server environment.

In **AI 文献助手** (AI assistant), choose up to five documents. Check the destination and your right to share the material before confirming. The endpoint receives your question, titles, abstracts and excerpts drawn from up to five pages per document. You can opt to save the conversation locally. Keep keys out of the repository.

</details>

## Data and backups

The default database, `data/library.sqlite3`, holds accounts, originals, reading copies, notes, search indexes and permissions. Set `DOCUNEST_DATA` before starting to select another directory. Existing data stays in its original location.

- As an administrator, go to **Avatar → 存储与备份 → 立即备份** (Storage and backups → Back up now). By default, the first time an administrator opens the library each day, the app creates a snapshot and keeps the seven most recent automatic snapshots.
- The database and backups are unencrypted. Protect them and keep a copy on another disk. Stop the server before manually copying the entire data directory.
- Restoring a snapshot replaces data for all users and signs everyone out. See the [deployment and recovery guide in Chinese](DEPLOYMENT.md) for details.

## Development and contributions

Flask and Waitress serve the application. PyMuPDF renders pages and extracts text. The front end uses plain JavaScript, HTML and CSS. Run the tests in the activated virtual environment.

```sh
python -m pip install pytest
python -m pytest tests -q
```

Tests use temporary databases, generated PDFs and simulated model responses. To [report an issue](https://github.com/kiraido/DocuNest/issues), include your environment, steps to reproduce and expected behavior. Use fictional examples and check `git diff --cached` before submitting changes. Keep personal documents, account details, backups and credentials private.

## License

DocuNest is licensed under the [GNU AGPLv3](LICENSE) (`AGPL-3.0-only`) and comes without warranty. When distributing a modified version, retain the license and copyright notices, identify your changes and provide corresponding source as required. If you modify the software and let users interact with it remotely over a network, prominently offer them free access to the complete corresponding source of the running version. See section 13.

DocuNest uses the AGPLv3 edition of [PyMuPDF](https://github.com/pymupdf/PyMuPDF). Third-party components retain their own licenses. Imported documents and personal notes are outside the scope of this project’s license.
