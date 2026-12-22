"""Personal settings and local library operations."""

import hashlib
import json
import os
import re
import secrets
import sqlite3
import threading
import time
from contextlib import closing
from urllib.parse import urlsplit

import pymupdf
from flask import Blueprint, Response, abort, current_app, g, request
from werkzeug.security import check_password_hash, generate_password_hash

from . import cookie_hash
from .db import db, document, now, one, rows, visible
from .library import check_page, text
from .papers import pdf_lock

center = Blueprint("center", __name__)
backup_lock = threading.Lock()


def uid():
    return g.user["id"]


def admin():
    return uid() == one("SELECT min(id) FROM users")[0]


def audit(action):
    db().execute(
        "INSERT INTO events(user,action,stamp) VALUES(?,?,?)", (uid(), action, now())
    )


def verify(data):
    if not isinstance(data.get("password"), str) or not check_password_hash(
        one("SELECT password FROM users WHERE id=?", uid())[0],
        data.get("password") or "",
    ):
        abort(403, "当前密码不正确")


def keyring():
    return current_app.extensions["docunest_keys"]


def config():
    profile = one("SELECT endpoint,model FROM profiles WHERE user=?", uid())
    if profile["endpoint"]:
        endpoint, key = keyring().get(cookie_hash(), ("", ""))
        return (
            profile["endpoint"],
            profile["model"],
            key if endpoint == profile["endpoint"] else "",
        )
    return tuple(os.getenv("DOCUNEST_AI_" + k, "") for k in ("URL", "MODEL", "KEY"))


def recover(data):
    user = one(
        "SELECT user,recovery FROM profiles JOIN users ON users.id=user WHERE name=?",
        text(data, "name", 50),
    )
    passwd = data.get("new")
    if not isinstance(passwd, str) or not 8 <= len(passwd) <= 256:
        abort(400, "新密码长度应为 8 至 256 位")
    token = hashlib.sha256(text(data, "code", 120).encode()).hexdigest()
    if not user or not secrets.compare_digest(token, user["recovery"] or ""):
        abort(403, "账号或恢复码错误")
    with db() as c:
        if not c.execute(
            "UPDATE profiles SET recovery=NULL WHERE user=? AND recovery=?",
            (user["user"], token),
        ).rowcount:
            abort(409, "恢复码已使用")
        c.execute(
            "UPDATE users SET password=? WHERE id=?",
            (generate_password_hash(passwd), user["user"]),
        )
        c.execute("DELETE FROM sessions WHERE user=?", (user["user"],))
    return {"ok": True}


@center.get("/api/me")
def me():
    user = dict(
        one(
            "SELECT nick,bio,length(avatar) AS avatar,prefs,endpoint,model,recovery IS NOT NULL AS recovery FROM profiles WHERE user=?",
            uid(),
        )
    )
    url, model, key = config()
    user.update(
        name=g.user["name"],
        admin=admin(),
        prefs=json.loads(user["prefs"]),
        connected=bool(url and model),
        target=urlsplit(url).hostname if url else "",
        hasKey=bool(key),
        revision=hashlib.sha256((url + "\0" + model).encode()).hexdigest(),
    )
    return user


@center.get("/api/me/avatar")
def avatar():
    data = one("SELECT avatar FROM profiles WHERE user=?", uid())[0]
    if not data:
        abort(404)
    return Response(data, mimetype="image/png")


@center.post("/api/me/avatar")
def set_avatar():
    f = request.files.get("avatar")
    data = None
    if f:
        raw = f.read(2_097_153)
        if len(raw) > 2_097_152 or not raw.startswith(
            (b"\x89PNG\r\n\x1a\n", b"\xff\xd8\xff")
        ):
            abort(400, "请选择 2 MB 内的 PNG 或 JPEG")
        try:
            with pdf_lock:
                with pymupdf.open(
                    stream=raw, filetype="png" if raw[0] == 137 else "jpeg"
                ) as img:
                    page = img[0]
                    if page.rect.get_area() > 25_000_000:
                        abort(400, "图片尺寸过大")
                    scale = 240 / max(page.rect.width, page.rect.height)
                    data = page.get_pixmap(matrix=pymupdf.Matrix(scale, scale)).tobytes(
                        "png"
                    )
        except (ValueError, RuntimeError, pymupdf.FileDataError):
            abort(400, "图片无法解析")
    with db() as c:
        c.execute("UPDATE profiles SET avatar=? WHERE user=?", (data, uid()))
    return {"ok": True}


@center.get("/api/devices")
def devices():
    return rows(
        "SELECT s.rowid AS id,agent,created,expires,s.token=? AS current FROM sessions s LEFT JOIN devices USING(token) WHERE user=? AND expires>? ORDER BY current DESC",
        cookie_hash(),
        uid(),
        now(),
    )


@center.post("/api/me/<action>")
def change(action):
    d = request.get_json()
    with db() as c:
        c.execute("BEGIN IMMEDIATE")
        if action == "profile":
            c.execute(
                "UPDATE profiles SET nick=?,bio=? WHERE user=?",
                (text(d, "nick", 36), text(d, "bio", 320), uid()),
            )
        elif action == "prefs":
            opts = {
                "theme": ["light", "dark", "system"],
                "scale": ["auto", "width", "page", "100", "125", "150"],
                "font": ["14", "15", "16", "18"],
                "focus": [True, False],
                "shortcuts": [True, False],
                "notify": [True, False],
            }
            if any(k not in opts or v not in opts[k] for k, v in d.items()):
                abort(400, "设置值有误")
            c.execute(
                "UPDATE profiles SET prefs=? WHERE user=?", (json.dumps(d), uid())
            )
        elif action == "devices":
            c.execute(
                "DELETE FROM sessions WHERE user=? AND token<>? AND (rowid=? OR ?=0)",
                (uid(), cookie_hash(), d.get("id"), d.get("id")),
            )
        elif action == "password":
            verify(d)
            new = d.get("new")
            if not isinstance(new, str) or not 8 <= len(new) <= 256:
                abort(400, "请输入 8 至 256 位新密码")
            c.execute(
                "UPDATE users SET password=? WHERE id=?",
                (generate_password_hash(new), uid()),
            )
            c.execute(
                "DELETE FROM sessions WHERE user=? AND token<>?", (uid(), cookie_hash())
            )
            c.execute("UPDATE profiles SET recovery=NULL WHERE user=?", (uid(),))
        elif action == "recovery":
            verify(d)
            code = secrets.token_urlsafe(24)
            c.execute(
                "UPDATE profiles SET recovery=? WHERE user=?",
                (hashlib.sha256(code.encode()).hexdigest(), uid()),
            )
            audit("生成恢复码")
            return {"code": code}
        elif action == "model":
            url, model = text(d, "endpoint", 512), text(d, "model", 120)
            try:
                u = urlsplit(url)
                if url and (
                    not u.hostname
                    or u.username
                    or u.password
                    or u.query
                    or u.fragment
                    or not (
                        u.scheme == "https"
                        or (
                            u.scheme == "http"
                            and u.hostname in ("localhost", "127.0.0.1", "::1")
                        )
                    )
                ):
                    abort(
                        400, "请使用 HTTPS 或本机 HTTP 地址，地址中不能含密钥或查询参数"
                    )
                if bool(url) != bool(model):
                    abort(400, "请同时填写模型和接口地址")
            except ValueError:
                abort(400, "地址无效")
            key = text(d, "key", 4096)
            if key and (not key.isascii() or not key.isprintable()):
                abort(400, "密钥格式错误")
            c.execute(
                "UPDATE profiles SET endpoint=?,model=? WHERE user=?",
                (url, model, uid()),
            )
            keyring()[cookie_hash()] = (url, key)
        else:
            abort(404)
        audit(
            {
                "password": "修改密码",
                "devices": "退出其他会话",
                "model": "更新模型",
                "prefs": "更新偏好",
                "profile": "更新个人资料",
            }[action]
        )
    return {"ok": True}


@center.route("/api/folders", methods=["GET", "POST"])
def folders():
    if request.method == "GET":
        result = rows("SELECT id,name FROM folders WHERE user=? ORDER BY name", uid())
        allowed = {d["id"] for d in visible()}
        for f in result:
            f["docs"] = [
                r[0]
                for r in db().execute(
                    "SELECT doc FROM filed WHERE folder=?", (f["id"],)
                )
                if r[0] in allowed
            ]
        return result
    d = request.get_json()
    name = text(d, "name", 60)
    try:
        with db() as c:
            if d.get("remove") is True:
                c.execute(
                    "DELETE FROM folders WHERE user=? AND id=?", (uid(), d.get("id"))
                )
            elif not name:
                abort(400, "请填写文件夹名称")
            elif d.get("id"):
                c.execute(
                    "UPDATE folders SET name=? WHERE id=? AND user=?",
                    (name, d["id"], uid()),
                )
            else:
                c.execute("INSERT INTO folders(user,name) VALUES(?,?)", (uid(), name))
    except sqlite3.IntegrityError:
        abort(409, "文件夹重名")
    return {"ok": True}


@center.get("/api/trash")
def trash():
    return rows(
        "SELECT id,title,filename,removed FROM docs JOIN trash ON id=doc WHERE owner=? ORDER BY removed DESC",
        uid(),
    )


@center.post("/api/batch")
def batch():
    d = request.get_json()
    action, ids, folder = d.get("action"), d.get("ids"), d.get("folder")
    if (
        not isinstance(ids, list)
        or not 1 <= len(ids) <= 1000
        or any(type(i) != int for i in ids)
    ):
        abort(400, "请选择 1 至 1000 份文献")
    with db() as c:
        c.execute("BEGIN IMMEDIATE")
        if action in ("add", "remove") and not one(
            "SELECT id FROM folders WHERE id=? AND user=?", folder, uid()
        ):
            abort(403)
        for doc in set(ids):
            if action in ("restore", "purge"):
                if not one(
                    "SELECT 1 FROM trash JOIN docs ON doc=id WHERE id=? AND owner=?",
                    doc,
                    uid(),
                ):
                    abort(404)
                if action == "restore":
                    c.execute("DELETE FROM trash WHERE doc=?", (doc,))
                else:
                    if d.get("confirm") != "永久删除":
                        abort(400)
                    c.execute("DELETE FROM docs WHERE id=?", (doc,))
                continue
            document(doc, "owner" if action == "trash" else "view")
            if action == "trash":
                c.execute("INSERT INTO trash VALUES(?,?)", (doc, now()))
            elif action == "add":
                c.execute("INSERT OR IGNORE INTO filed VALUES(?,?)", (folder, doc))
            elif action == "remove":
                c.execute("DELETE FROM filed WHERE folder=? AND doc=?", (folder, doc))
            elif action in ("star", "unstar"):
                c.execute(
                    "INSERT INTO reading(user,doc,favorite) VALUES(?,?,?) ON CONFLICT(user,doc) DO UPDATE SET favorite=excluded.favorite",
                    (uid(), doc, action == "star"),
                )
            else:
                abort(400)
        audit("批量操作 " + action + " × " + str(len(set(ids))))
    return {"ok": True}


def folder():
    path = current_app.config["DATABASE"].parent / "backups"
    path.mkdir(exist_ok=True)
    return path


def snapshot(kind):
    # Only publish a complete, checked copy. Login cookies never survive recovery.
    path = folder() / (
        kind
        + "-"
        + time.strftime("%Y%m%d-%H%M%S")
        + "-"
        + secrets.token_hex(3)
        + ".sqlite3"
    )
    tmp = path.with_suffix(".part")
    with closing(sqlite3.connect(tmp)) as dest:
        db().backup(dest, pages=512)
        dest.execute("PRAGMA journal_mode=DELETE")
        dest.execute("DELETE FROM devices")
        dest.execute("DELETE FROM sessions")
        dest.commit()
        if dest.execute("PRAGMA quick_check").fetchone()[0] != "ok":
            abort(500, "备份校验未通过")
    tmp.replace(path)
    return path


def daily():
    if one("SELECT 1 FROM options WHERE name='daily' AND value='off'"):
        return
    with backup_lock:
        if any(folder().glob("daily-" + time.strftime("%Y%m%d") + "-*.sqlite3")):
            return
        snapshot("daily")
        for old in sorted(folder().glob("daily-*.sqlite3"))[:-7]:
            old.unlink()


@center.route("/api/storage", methods=["GET", "POST"])
def storage():
    size = one(
        "SELECT count(*),coalesce(sum(length(original)+coalesce(length(converted),0)),0) FROM files JOIN docs ON docs.id=files.doc WHERE owner=?",
        uid(),
    )
    result = {"count": size[0], "bytes": size[1], "admin": admin()}
    if not admin():
        if request.method == "POST":
            abort(403)
        return result
    if request.method == "POST":
        d = request.get_json()
        action = d.get("action")
        with backup_lock:
            if action == "create":
                snapshot("manual")
            elif action == "daily":
                with db() as c:
                    c.execute(
                        "INSERT OR REPLACE INTO options VALUES('daily',?)",
                        ("on" if d.get("on") else "off",),
                    )
            elif action == "restore":
                verify(d)
                name = text(d, "name", 96)
                if not re.fullmatch(
                    r"(daily|manual|safety)-\d{8}-\d{6}-[0-9a-f]{6}\.sqlite3", name
                ):
                    abort(400)
                source = folder() / name
                if not source.is_file() or source.is_symlink():
                    abort(404)
                with closing(
                    sqlite3.connect(source.as_uri() + "?mode=ro", uri=True)
                ) as src:
                    if (
                        src.execute("PRAGMA quick_check").fetchone()[0] != "ok"
                        or src.execute("PRAGMA foreign_key_check").fetchone()
                    ):
                        abort(400, "备份校验失败")
                    if not src.execute(
                        "SELECT 1 FROM users WHERE id=? AND name=?",
                        (uid(), g.user["name"]),
                    ).fetchone():
                        abort(400, "管理员不匹配")
                    snapshot("safety")
                    src.backup(db())
                    with db() as c:
                        c.execute("DELETE FROM sessions")
                        audit("恢复本机备份")
                    keyring().clear()
                return {"restored": True}
            else:
                abort(400)
    result.update(
        path=str(folder()),
        database=current_app.config["DATABASE"].stat().st_size,
        daily=not one("SELECT 1 FROM options WHERE name='daily' AND value='off'"),
        backups=[
            dict(name=p.name, size=p.stat().st_size, stamp=int(p.stat().st_mtime))
            for p in sorted(
                folder().glob("*.sqlite3"),
                key=lambda p: p.stat().st_mtime,
                reverse=True,
            )
        ],
    )
    return result


@center.route("/api/admin", methods=["GET", "POST"])
def administration():
    if not admin():
        abort(403)
    if request.method == "POST":
        d = request.get_json()
        target = d.get("user")
        if type(target) != int or target == uid() or type(d.get("disabled")) != bool:
            abort(400)
        with db() as c:
            c.execute(
                "UPDATE profiles SET disabled=? WHERE user=?", (d["disabled"], target)
            )
            if d["disabled"]:
                c.execute("DELETE FROM sessions WHERE user=?", (target,))
            audit(("停用" if d["disabled"] else "启用") + "账号 #" + str(target))
    return dict(
        users=rows(
            "SELECT id,name,disabled,(SELECT count(*) FROM docs WHERE owner=u.id) AS total FROM users u JOIN profiles p ON u.id=p.user"
        ),
        logs=rows(
            "SELECT name,action,stamp FROM events JOIN users ON events.user=users.id ORDER BY events.id DESC LIMIT 100"
        ),
        online=one("SELECT count(*) FROM sessions WHERE expires>?", now())[0],
        dbsize=current_app.config["DATABASE"].stat().st_size,
    )


def participants(doc):
    return rows(
        """SELECT u.id,u.name,p.nick,a.level AS direct,
        CASE WHEN u.id=d.owner THEN 'owner' WHEN a.level IS NOT NULL THEN a.level
        WHEN max(s.level='annotate') THEN 'annotate' ELSE 'view' END AS role
        FROM docs d JOIN users u JOIN profiles p ON p.user=u.id
        LEFT JOIN grants a ON a.user=u.id AND a.doc=d.id
        LEFT JOIN members m ON m.user=u.id
        LEFT JOIN shares s ON s.code=m.code AND s.doc=d.id AND (s.expires IS NULL OR s.expires>?)
        WHERE d.id=? AND (u.id=d.owner OR a.user IS NOT NULL OR s.code IS NOT NULL)
        GROUP BY u.id""",
        now(),
        doc,
    )


def notify(doc, note, body, kind, targets):
    for u in participants(doc):
        if u["id"] == uid() or u["role"] == "blocked":
            continue
        mentioned = re.search("@" + re.escape(u["name"]) + r"(?![\w-])", body, re.I)
        if mentioned or u["id"] in targets:
            db().execute(
                "INSERT INTO alerts(user,actor,doc,note,kind,created) VALUES(?,?,?,?,?,?)",
                (u["id"], uid(), doc, note, "提到了你" if mentioned else kind, now()),
            )


@center.route("/api/docs/<int:doc>/team", methods=["GET", "POST"])
def team(doc):
    item = document(doc, "owner" if request.method == "POST" else "view")
    if request.method == "POST":
        d = request.get_json()
        target = one("SELECT id FROM users WHERE name=?", text(d, "name", 50))
        level = d.get("level")
        if not target or target[0] == uid():
            abort(400, "请填写其他已注册用户的登录名")
        if level not in ("annotate", "view", "blocked", "inherit"):
            abort(400)
        with db() as c:
            if level == "inherit":
                c.execute("DELETE FROM grants WHERE doc=? AND user=?", (doc, target[0]))
            else:
                c.execute(
                    "INSERT OR REPLACE INTO grants VALUES(?,?,?)",
                    (doc, target[0], level),
                )
            notify(doc, None, "", "更新了你的文献权限", {target[0]})
            audit("更新文献 #" + str(doc) + " 的成员权限")
    return [
        p
        for p in participants(doc)
        if item["role"] == "owner" or p["role"] != "blocked"
    ]


@center.get("/api/sharing")
def sharing():
    return [
        dict(
            d,
            links=rows("SELECT code,level,expires FROM shares WHERE doc=?", d["id"]),
            team=participants(d["id"]),
            visits=rows(
                "SELECT name,count(*) AS times,max(opened) AS last FROM visits v JOIN users u ON u.id=v.user WHERE v.doc=? AND v.user<>? GROUP BY v.user",
                d["id"],
                uid(),
            ),
        )
        for d in visible(
            " AND owner=:me AND (EXISTS(SELECT 1 FROM shares WHERE doc=d.id) OR EXISTS(SELECT 1 FROM grants WHERE doc=d.id))"
        )
    ]


@center.route("/api/inbox", methods=["GET", "POST"])
def inbox():
    allowed = {d["id"]: d["title"] for d in visible()}
    if request.method == "POST":
        i = request.get_json().get("id")
        with db() as c:
            c.execute(
                "UPDATE alerts SET seen=1 WHERE user=? AND (id=? OR ?=0)", (uid(), i, i)
            )
    return [
        dict(r, title=allowed[r["doc"]])
        for r in rows(
            """SELECT a.*,u.name,n.page FROM alerts a JOIN users u ON u.id=a.actor LEFT JOIN notes n ON n.id=a.note WHERE a.user=? ORDER BY a.id DESC""",
            uid(),
        )
        if r["doc"] in allowed
    ]


@center.get("/api/journal")
def journal():
    allowed = {d["id"]: d["title"] for d in visible()}
    data = rows(
        """SELECT n.id,n.doc,n.page,n.body,n.created,n.kind,n.user,u.name,EXISTS(SELECT 1 FROM alerts WHERE note=n.id AND user=?) AS mentioned,a.quote,coalesce(a.done,0) AS done,
        (SELECT group_concat(u2.name||'：'||r.body,char(10)) FROM replies r JOIN users u2 ON u2.id=r.user WHERE r.note=n.id) AS thread
        FROM notes n JOIN users u ON n.user=u.id LEFT JOIN anchors a ON a.note=n.id
        WHERE n.user=? OR EXISTS(SELECT 1 FROM replies WHERE note=n.id AND user=?) OR
        (coalesce(a.done,0)=0 AND (n.kind='comment' OR EXISTS(SELECT 1 FROM replies WHERE note=n.id) OR EXISTS(SELECT 1 FROM alerts WHERE note=n.id AND user=?)))
        ORDER BY n.id DESC""",
        uid(),
        uid(),
        uid(),
        uid(),
    )
    return [dict(r, title=allowed[r["doc"]]) for r in data if r["doc"] in allowed]


@center.route("/api/bookmarks", methods=["GET", "POST"])
def bookmarks():
    if request.method == "POST":
        d = request.get_json()
        doc = d.get("doc")
        page = check_page(document(doc), d.get("page"))
        with db() as c:
            if d.get("remove"):
                c.execute(
                    "DELETE FROM bookmarks WHERE user=? AND doc=? AND page=?",
                    (uid(), doc, page),
                )
            else:
                c.execute(
                    "INSERT OR REPLACE INTO bookmarks VALUES(?,?,?,?)",
                    (uid(), doc, page, text(d, "label", 100)),
                )
    allowed = {d["id"]: d["title"] for d in visible()}
    return [
        dict(r, title=allowed[r["doc"]])
        for r in rows("SELECT * FROM bookmarks WHERE user=? ORDER BY doc,page", uid())
        if r["doc"] in allowed
    ]


@center.post("/api/pulse")
def pulse():
    doc = request.get_json().get("doc")
    document(doc)
    with db() as c:
        c.execute("BEGIN IMMEDIATE")
        last = one("SELECT max(stamp) FROM activity WHERE user=?", uid())[0] or 0
        if now() - last >= 14:
            c.execute("INSERT INTO activity VALUES(?,?,?,15)", (uid(), doc, now()))
    return {"ok": True}


@center.get("/api/trends")
def trends():
    period = request.args.get("period", "7")
    start = (
        int(time.mktime(time.strptime(time.strftime("%Y") + "0101", "%Y%m%d")))
        if period == "year"
        else now() - 86400 * max(1, min(365, request.args.get("period", 7, type=int)))
    )
    fmt = "%Y-%m" if period in ("year", "365") else "%Y-%m-%d"
    allowed = {d["id"] for d in visible()}
    out = {}
    for r in rows(
        "SELECT doc,opened AS stamp,0 AS seconds FROM visits WHERE user=? AND opened>=? UNION ALL SELECT doc,stamp,seconds FROM activity WHERE user=? AND stamp>=?",
        uid(),
        start,
        uid(),
        start,
    ):
        if r["doc"] not in allowed:
            continue
        k = time.strftime(fmt, time.localtime(r["stamp"]))
        point = out.setdefault(k, dict(stamp=k, opens=0, seconds=0))
        point["seconds"] += r["seconds"]
        point["opens"] += int(not r["seconds"])
    return [out[k] for k in sorted(out)]


@center.route("/api/chats", methods=["GET", "DELETE"])
def chats():
    if request.method == "DELETE":
        with db() as c:
            c.execute("DELETE FROM chats WHERE user=?", (uid(),))
    allowed = {d["id"] for d in visible()}
    return [
        r
        for r in rows(
            "SELECT * FROM chats WHERE user=? ORDER BY id DESC LIMIT 100", uid()
        )
        if set(json.loads(r["docs"])) <= allowed
    ]


def guard(app):
    """Avoid restoring a live snapshot while any other request is active."""
    app.extensions["docunest_keys"] = {}
    gate = threading.Lock()
    busy = set()
    exclusive = object()

    @app.before_request
    def enter():
        restore = (
            request.path == "/api/storage"
            and request.method == "POST"
            and request.is_json
            and isinstance(request.get_json(silent=True), dict)
            and request.json.get("action") == "restore"
        )
        with gate:
            if exclusive in busy or (restore and busy):
                abort(409, "文献库忙，请稍后再试")
            g.ticket = exclusive if restore else object()
            busy.add(g.ticket)

    @app.teardown_request
    def leave(_):
        with gate:
            busy.discard(g.get("ticket"))
