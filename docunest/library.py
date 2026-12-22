import hashlib
import sqlite3
from io import BytesIO
from pathlib import Path

from flask import Blueprint, Response, abort, g, jsonify, request, send_file

from . import papers
from .db import db, document, now, one, rows, visible

library = Blueprint("library", __name__)


def text(data, key, length=256):
    value = data.get(key, "")
    if not isinstance(value, str) or len(value) > length:
        abort(400, "字段过长或格式错误")
    return value.strip()


def check_page(item, page):
    if type(page) is not int or not 1 <= page <= item["pages"]:
        abort(400, "页码超出范围")
    return page


def rectangle(data):
    rect = data.get("rect")
    if (
        not isinstance(rect, list)
        or len(rect) != 4
        or not all(type(v) in (int, float) and 0 <= v <= 1 for v in rect)
    ):
        abort(400, "无效的选区")
    x, y, w, h = rect
    if min(w, h) < 0.002 or x + w > 1.00001 or y + h > 1.00001:
        abort(400, "选区过小或超出页面")
    return rect


def pdf(doc):
    return one("SELECT coalesce(converted,original) FROM files WHERE doc=?", doc)[0]


@library.get("/api/docs")
def listing():
    q = request.args.get("q", "").strip()[:128]
    clause = ""
    if q:
        # trigram 可检索中文子串，短词使用普通子串匹配。
        match = (
            "SELECT p.doc FROM fulltext JOIN pages p ON p.rowid=fulltext.rowid WHERE fulltext MATCH :phrase"
            if len(q) >= 3
            else "SELECT doc FROM pages WHERE instr(lower(body),lower(:q))"
        )
        clause = (
            """ AND (instr(lower(filename||' '||title||' '||authors||' '||tags||' '||abstract),lower(:q))
                    OR d.id IN (SELECT doc FROM notes WHERE instr(lower(body),lower(:q)))
                    OR d.id IN (SELECT n.doc FROM notes n LEFT JOIN anchors x ON x.note=n.id LEFT JOIN replies z ON z.note=n.id
                      WHERE instr(lower(x.quote),lower(:q)) OR instr(lower(z.body),lower(:q)))
                    OR d.id IN ("""
            + match
            + "))"
        )
    return jsonify(
        visible(
            clause + " ORDER BY coalesce(touched,created) DESC,d.id DESC",
            q=q,
            phrase='"' + q.replace('"', '""') + '"',
        )
    )


@library.post("/api/docs")
def upload():
    f = request.files.get("file")
    if not f or not f.filename:
        abort(400, "请选择文件")
    name = Path(f.filename.replace("\\", "/")).name[:255]
    ext = Path(name).suffix.lower()
    data = f.read()
    if (
        ext not in (".pdf", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx")
        or not data
        or len(data) > 50 * 1024**2
    ):
        abort(400, "支持 50 MB 以内的 PDF、DOC/DOCX、XLS/XLSX、PPT/PPTX")
    uid = g.user["id"]
    digest = hashlib.sha256(data).hexdigest()
    if one("SELECT id FROM docs WHERE owner=? AND digest=?", uid, digest):
        abort(409, "已存在相同原件，请检查文献库和回收站")
    converted = papers.to_pdf(data, ext) if ext != ".pdf" else None
    metadata, pages = papers.extract(converted or data)
    title = (
        text(request.form, "title")
        or (metadata.get("title") or "").strip()[:256]
        or Path(name).stem
    )
    authors = (metadata.get("author") or "")[:256]
    tags = (metadata.get("keywords") or "")[:256]
    abstract = (metadata.get("subject") or " ".join(pages[0].split())[:240])[:4000]
    try:
        with db() as conn:
            doc = conn.execute(
                "INSERT INTO docs(owner,title,authors,tags,abstract,filename,pages,created,digest) "
                "VALUES(?,?,?,?,?,?,?,?,?)",
                (uid, title, authors, tags, abstract, name, len(pages), now(), digest),
            ).lastrowid
            conn.execute("INSERT INTO files VALUES(?,?,?)", (doc, data, converted))
            conn.executemany(
                "INSERT INTO pages(doc,page,body) VALUES(?,?,?)",
                ((doc, i, p) for i, p in enumerate(pages, 1)),
            )
    except sqlite3.IntegrityError:
        abort(409, "重复导入")
    return jsonify(id=doc), 201


@library.route("/api/docs/<int:doc>", methods=["GET", "PATCH", "DELETE"])
def detail(doc):
    if request.method in ("GET", "HEAD"):
        return jsonify(document(doc))
    item = document(doc, "owner")
    with db() as conn:
        if request.method == "DELETE":
            conn.execute("INSERT OR IGNORE INTO trash VALUES(?,?)", (doc, now()))
            return jsonify(ok=True)
        data = request.get_json()
        values = [
            text(data, k, n) if k in data else item[k]
            for k, n in (
                ("title", 256),
                ("authors", 256),
                ("tags", 256),
                ("abstract", 4000),
            )
        ]
        if not values[0]:
            abort(400, "标题不能为空")
        conn.execute(
            "UPDATE docs SET title=?,authors=?,tags=?,abstract=? WHERE id=?",
            (*values, doc),
        )
    return jsonify(ok=True)


@library.get("/api/docs/<int:doc>/file")
def download(doc):
    item = document(doc)
    return send_file(
        BytesIO(one("SELECT original FROM files WHERE doc=?", doc)[0]),
        as_attachment=True,
        download_name=item["filename"],
    )


@library.get("/api/docs/<int:doc>/pages/<int:page>")
def page_image(doc, page):
    check_page(document(doc), page)
    width = min(2100, max(100, request.args.get("width", 1250, type=int)))
    return Response(papers.render(pdf(doc), page, width), mimetype="image/png")


@library.get("/api/docs/<int:doc>/pages/<int:page>/text")
def page_text(doc, page):
    check_page(document(doc), page)
    return jsonify(papers.glyphs(pdf(doc), page))


@library.post("/api/docs/<int:doc>/extract")
def extract_area(doc):
    data = request.get_json()
    page = check_page(document(doc), data.get("page"))
    rect = rectangle(data)
    source = pdf(doc)
    result = papers.render(source, page, 1400, rect, text=True)
    if not result.strip() or data.get("ocr") is True:
        result = papers.recognize(papers.render(source, page, 1400, rect))
    return jsonify(text=result)


@library.post("/api/docs/<int:doc>/reading")
def reading(doc):
    item = document(doc)
    data = request.get_json()
    uid = g.user["id"]
    with db() as conn:
        if "favorite" in data:
            conn.execute(
                "INSERT INTO reading(user,doc,favorite) VALUES(?,?,?) ON CONFLICT(user,doc) "
                "DO UPDATE SET favorite=excluded.favorite",
                (uid, doc, int(bool(data["favorite"]))),
            )
        if "page" in data:
            page = check_page(item, data["page"])
            conn.execute(
                "INSERT INTO reading(user,doc,page,touched) VALUES(?,?,?,?) ON CONFLICT(user,doc) "
                "DO UPDATE SET page=excluded.page,touched=excluded.touched",
                (uid, doc, page, now()),
            )
            if data.get("open"):
                conn.execute(
                    "INSERT INTO visits(user,doc,opened) VALUES(?,?,?)",
                    (uid, doc, now()),
                )
    return jsonify(ok=True)


@library.get("/api/docs/<int:doc>/find")
def find(doc):
    document(doc)
    q = request.args.get("q", "").strip()[:100]
    if not q:
        return []
    return rows(
        "SELECT page,substr(body,max(1,instr(lower(body),lower(?))-26),85) AS excerpt "
        "FROM pages WHERE doc=? AND instr(lower(body),lower(?)) ORDER BY page LIMIT 100",
        q,
        doc,
        q,
    )
