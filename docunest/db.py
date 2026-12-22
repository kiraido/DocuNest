import sqlite3
import time

from flask import abort, current_app, g


def now():
    return int(time.time())


def db():
    if "connection" not in g:
        conn = sqlite3.connect(current_app.config["DATABASE"], timeout=10)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys=ON")
        g.connection = conn
    return g.connection


def one(sql, *params):
    return db().execute(sql, params).fetchone()


def rows(sql, *params):
    return [dict(r) for r in db().execute(sql, params)]


# 分享失效或撤销后，历史记录、搜索、图谱与文件读取都必须立即失去访问权。
LIBRARY = """
WITH access AS (
 SELECT doc, max(level='annotate') AS writable FROM shares JOIN members USING(code)
 WHERE user=:me AND (expires IS NULL OR expires>:now) GROUP BY doc
)
SELECT d.id,d.title,d.authors,d.tags,d.abstract,d.filename,d.owner,d.pages,d.created,
 CASE WHEN owner=:me THEN 'owner' WHEN coalesce(p.level, '')='annotate' OR (p.level IS NULL AND writable) THEN 'annotate' ELSE 'view' END AS role,
 coalesce(r.page,1) AS page, coalesce(r.favorite,0) AS favorite, r.touched,
 (SELECT count(*) FROM notes n WHERE n.doc=d.id) AS notes
FROM docs d LEFT JOIN access a ON a.doc=d.id
LEFT JOIN grants p ON p.doc=d.id AND p.user=:me
LEFT JOIN reading r ON r.doc=d.id AND r.user=:me
WHERE (owner=:me OR coalesce(p.level,'') IN ('view','annotate') OR (p.level IS NULL AND a.doc IS NOT NULL)) AND NOT EXISTS(SELECT 1 FROM trash t WHERE t.doc=d.id)
"""


def visible(clause="", **params):
    return [
        dict(r)
        for r in db().execute(
            LIBRARY + clause, dict(me=g.user["id"], now=now(), **params)
        )
    ]


def document(doc, required="view"):
    found = visible(" AND d.id=:id", id=doc)
    if not found:
        abort(404, "文献不存在或分享已失效")
    item = found[0]
    levels = {"view": 0, "annotate": 1, "owner": 2}
    if levels[item["role"]] < levels[required]:
        abort(403, "当前权限不足")
    return item
