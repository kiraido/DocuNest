import json
import secrets

from flask import Blueprint, abort, g, jsonify, request

from .db import db, document, now, one, rows
from .center import notify, participants, uid
from .library import check_page, rectangle, text

collaboration = Blueprint("collaboration", __name__)


def settings(data):
    level, days = data.get("level"), data.get("days")
    if (
        level not in ("view", "annotate")
        or type(days) is not int
        or not 0 <= days <= 3650
    ):
        abort(400, "请指定权限和有效天数，0 表示永久有效")
    return level, now() + 86400 * days if days else None


@collaboration.route("/api/docs/<int:doc>/shares", methods=["GET", "POST"])
def shares(doc):
    document(doc, "owner")
    if request.method != "POST":
        return rows(
            "SELECT s.*, (SELECT count(*) FROM members m WHERE m.code=s.code) AS joined "
            "FROM shares s WHERE doc=? ORDER BY created DESC",
            doc,
        )
    level, expires = settings(request.get_json())
    code = secrets.token_urlsafe(18)
    with db() as conn:
        conn.execute(
            "INSERT INTO shares VALUES(?,?,?,?,?)", (code, doc, level, expires, now())
        )
    return jsonify(code=code), 201


@collaboration.route("/api/docs/<int:doc>/shares/<code>", methods=["PATCH", "DELETE"])
def change_share(doc, code):
    document(doc, "owner")
    with db() as conn:
        if request.method == "DELETE":
            cur = conn.execute("DELETE FROM shares WHERE doc=? AND code=?", (doc, code))
        else:
            level, expires = settings(request.get_json())
            cur = conn.execute(
                "UPDATE shares SET level=?,expires=? WHERE doc=? AND code=?",
                (level, expires, doc, code),
            )
        if not cur.rowcount:
            abort(404)
    return jsonify(ok=True)


@collaboration.route("/api/docs/<int:doc>/notes", methods=["GET", "POST"])
def notes(doc):
    if request.method != "POST":
        document(doc)
        result = rows(
            "SELECT n.*,u.name,a.quote,a.boxes,a.color,a.done FROM notes n JOIN users u ON u.id=n.user "
            "LEFT JOIN anchors a ON a.note=n.id "
            "WHERE n.doc=? ORDER BY page,created,id",
            doc,
        )
        for n in result:
            n["rect"] = json.loads(n["rect"]) if n["rect"] else None
            n["boxes"] = json.loads(n["boxes"] or "[]")
            n["replies"] = []
        by_id = {n["id"]: n for n in result}
        for r in rows(
            "SELECT r.*,u.name FROM replies r JOIN users u ON r.user=u.id "
            "JOIN notes n ON r.note=n.id WHERE n.doc=? ORDER BY r.id",
            doc,
        ):
            if r["note"] in by_id:
                by_id[r["note"]]["replies"].append(r)
        return result
    data = request.get_json()
    with db() as conn:
        conn.execute("BEGIN IMMEDIATE")
        item = document(doc, "annotate")
        page = check_page(item, data.get("page"))
        kind = data.get("kind")
        body = text(data, "body", 8000)
        if not body or kind not in ("note", "comment", "highlight"):
            abort(400, "请填写笔记内容并选择类型")
        rect = (
            rectangle(data)
            if data.get("rect") is not None or kind == "highlight"
            else None
        )
        boxes = data.get("boxes", [])
        quote = text(data, "quote", 8000)
        color = data.get("color", "gold")
        if color not in ("gold", "mint", "rose", "sky"):
            abort(400, "无效颜色")
        if not isinstance(boxes, list) or len(boxes) > 500 or (boxes and not rect):
            abort(400, "无效选区")
        for box in boxes:
            rectangle({"rect": box})
        cur = conn.execute(
            "INSERT INTO notes(doc,user,page,kind,body,rect,created) VALUES(?,?,?,?,?,?,?)",
            (
                doc,
                g.user["id"],
                page,
                kind,
                body,
                json.dumps(rect) if rect else None,
                now(),
            ),
        )
        conn.execute(
            "INSERT INTO anchors(note,quote,boxes,color) VALUES(?,?,?,?)",
            (cur.lastrowid, quote, json.dumps(boxes), color),
        )
        notify(doc, cur.lastrowid, body, "添加了批注", {item["owner"]})
    return jsonify(id=cur.lastrowid), 201


@collaboration.post("/api/docs/<int:doc>/notes/<int:note>/thread")
def discuss(doc, note):
    data = request.get_json()
    with db() as conn:
        conn.execute("BEGIN IMMEDIATE")
        item = document(doc, "annotate")
        parent = one("SELECT user FROM notes WHERE id=? AND doc=?", note, doc)
        if not parent:
            abort(404)
        if "done" in data:
            if item["role"] != "owner" and parent["user"] != g.user["id"]:
                abort(403, "只有发起人和文献所有者可以处理讨论")
            if type(data["done"]) is not bool:
                abort(400)
            conn.execute(
                "INSERT INTO anchors(note,done) VALUES(?,?) "
                "ON CONFLICT(note) DO UPDATE SET done=excluded.done",
                (note, data["done"]),
            )
        else:
            body = text(data, "body", 4000)
            if not body:
                abort(400, "请填写回复")
            if one("SELECT 1 FROM anchors WHERE note=? AND done=1", note):
                abort(409, "讨论已解决，请先重新打开")
            conn.execute(
                "INSERT INTO replies(note,user,body,created) VALUES(?,?,?,?)",
                (note, g.user["id"], body, now()),
            )
        watchers = {parent["user"], item["owner"]} | {
            r[0] for r in conn.execute("SELECT user FROM replies WHERE note=?", (note,))
        }
        notify(
            doc,
            note,
            body if "done" not in data else "",
            (
                "回复了讨论"
                if "done" not in data
                else ("解决了讨论" if data["done"] else "重开了讨论")
            ),
            watchers,
        )
    return jsonify(ok=True)


@collaboration.route(
    "/api/docs/<int:doc>/notes/<int:note>", methods=["PATCH", "DELETE"]
)
def edit_note(doc, note):
    with db() as conn:
        conn.execute("BEGIN IMMEDIATE")
        item = document(doc, "annotate")
        existing = one("SELECT * FROM notes WHERE doc=? AND id=?", doc, note)
        if not existing:
            abort(404)
        if existing["user"] != g.user["id"] and not (
            item["role"] == "owner" and request.method == "DELETE"
        ):
            abort(403, "只能修改自己的笔记")
        if request.method == "DELETE":
            conn.execute("DELETE FROM notes WHERE id=?", (note,))
        else:
            body = text(request.get_json(), "body", 8000)
            if not body:
                abort(400, "笔记不能为空")
            conn.execute("UPDATE notes SET body=? WHERE id=?", (body, note))
    return jsonify(ok=True)


@collaboration.post("/api/docs/<int:doc>/presence")
def presence(doc):
    document(doc)
    uid = g.user["id"]
    with db() as conn:
        conn.execute("DELETE FROM presence WHERE seen<?", (now() - 18,))
        conn.execute(
            "INSERT INTO presence VALUES(?,?,?) ON CONFLICT(user,doc) DO UPDATE SET seen=excluded.seen",
            (uid, doc, now()),
        )
    allowed = {r["id"] for r in participants(doc) if r["role"] != "blocked"}
    return [
        {"name": r["name"]}
        for r in rows(
            "SELECT u.id,u.name FROM presence p JOIN users u ON u.id=p.user WHERE doc=? ORDER BY name",
            doc,
        )
        if r["id"] in allowed
    ]
