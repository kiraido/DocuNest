from contextlib import contextmanager
from io import BytesIO

import pymupdf
import pytest

from docunest import create_app
from docunest.db import db


@pytest.fixture
def app(tmp_path):
    app = create_app(tmp_path)
    app.testing = True
    return app


def client(app, name="reader"):
    c = app.test_client()
    c.environ_base["HTTP_X_DOCUNEST"] = "1"
    response = c.post(
        "/api/account/register", json={"name": name, "password": "fixture-password"}
    )
    assert response.status_code == 200
    return c


def upload(c, title="知识网络"):
    with pymupdf.open() as doc:
        doc.new_page().insert_text((50, 60), "Research in 2026")
        doc.new_page().insert_text((50, 60), "阅读辅助与批注", fontname="china-s")
        doc.set_metadata({"title": title, "author": "林", "keywords": "图谱, 检索"})
        data = doc.tobytes()
    r = c.post("/api/docs", data={"file": (BytesIO(data), "paper.pdf")})
    assert r.status_code == 201
    return "/api/docs/" + str(r.json["id"]), data


def share(owner, guest, path, level="annotate"):
    code = owner.post(path + "/shares", json={"level": level, "days": 1}).json["code"]
    assert guest.get("/s/" + code).status_code == 302
    return path + "/shares/" + code


def test_login_session(app):
    c = app.test_client()
    assert c.get("/api/docs").status_code == 401
    assert c.post("/api/account/register", json={}).status_code == 403
    c = client(app)
    assert c.get("/").status_code == 200
    c.post("/api/account/logout")
    assert c.get("/api/docs").status_code == 401
    assert (
        c.post(
            "/api/account/login", json={"name": "reader", "password": "wrong-pass"}
        ).status_code
        == 401
    )
    assert (
        c.post(
            "/api/account/login",
            json={"name": "reader", "password": "fixture-password"},
        ).status_code
        == 200
    )


def test_ingest_search_and_delete(app):
    c = client(app)
    path, data = upload(c)
    assert (
        c.post("/api/docs", data={"file": (BytesIO(data), "other.pdf")}).status_code
        == 409
    )
    assert (
        c.post("/api/docs", data={"file": (BytesIO(b"bad"), "bad.pdf")}).status_code
        == 422
    )
    for q in ("阅读辅助", "批注", "图谱", "research"):
        assert len(c.get("/api/docs", query_string={"q": q}).json) == 1
    assert c.get(path + "/file").data == data
    assert c.get(path + "/pages/2").mimetype == "image/png"
    assert c.get(path + "/find?q=批注").json[0]["page"] == 2
    assert (
        "Research"
        in c.post(path + "/extract", json={"page": 1, "rect": [0, 0, 1, 1]}).json[
            "text"
        ]
    )
    assert c.post(path + "/reading", json={"page": 3}).status_code == 400
    c.post(path + "/reading", json={"page": 2, "open": True})
    c.post(path + "/reading", json={"favorite": True})
    assert c.get(path).json["page"] == 2
    assert c.get("/api/history").json[0]["times"] == 1
    assert c.delete(path).status_code == 200
    assert not c.get("/api/docs?q=阅读辅助").json
    with app.app_context():
        assert db().execute("SELECT count(*) FROM trash").fetchone()[0] == 1
    assert (
        c.post("/api/batch", json={"action": "restore", "ids": [1]}).status_code == 200
    )
    assert c.get(path + "/file").data == data
    assert c.delete(path).status_code == 200
    assert (
        c.post(
            "/api/batch", json={"action": "purge", "ids": [1], "confirm": "永久删除"}
        ).status_code
        == 200
    )
    with app.app_context():
        for table in ["docs", "files", "pages", "reading", "visits"]:
            assert not db().execute("SELECT * FROM " + table).fetchall()


def test_access_follows_exact_link(app):
    owner, guest, stranger = [client(app, n) for n in ("owner", "guest", "stranger")]
    path, _ = upload(owner)
    link = share(owner, guest, path)
    other = share(owner, guest, path, "view")
    assert stranger.get(path + "/file").status_code == 404
    assert not stranger.get("/api/docs").json
    assert guest.get(path + "/shares").status_code == 403
    assert guest.delete(path).status_code == 403
    assert guest.patch(link, json={"level": "view", "days": 2}).status_code == 403
    assert guest.get(path).json["role"] == "annotate"
    note = {
        "page": 1,
        "kind": "highlight",
        "body": "important",
        "rect": [0.1, 0.2, 0.4, 0.1],
        "user": 1,
    }
    assert guest.post(path + "/notes", json=note).status_code == 201
    assert owner.get(path + "/notes").json[0]["name"] == "guest"
    assert owner.patch(link, json={"level": "view", "days": 3}).status_code == 200
    assert guest.get(path).json["role"] == "view"
    assert guest.post(path + "/notes", json=note).status_code == 403
    owner.delete(link)
    assert guest.get(path).status_code == 200
    owner.delete(other)
    for suffix in ("", "/notes", "/file", "/pages/1", "/find?q=test"):
        assert guest.get(path + suffix).status_code == 404
    assert guest.get("/api/graph/1").status_code == 404
    assert guest.get("/api/docs?q=important").json == []


def test_expiry_and_login_return(app):
    owner, guest = client(app, "owner"), client(app, "guest")
    path, _ = upload(owner)
    link = share(owner, guest, path)
    url = "/s/" + link.split("/")[-1]
    assert app.test_client().get(url).status_code == 200
    with app.app_context(), db() as conn:
        conn.execute("UPDATE shares SET expires=1")
    assert guest.get(url).status_code == 410
    assert guest.get(path).status_code == 404
    assert guest.get("/api/docs").json == []


def test_graph_and_note_scope(app):
    a, b = client(app, "A"), client(app, "B")
    path, _ = upload(a)
    other, _ = upload(a, "测试文献")
    share(a, b, path)
    assert len(a.get("/api/graph/1").json["links"]) == 1
    assert len(b.get("/api/graph/1").json["nodes"]) == 1
    note = {"page": 1, "kind": "note", "body": "first"}
    assert a.post(path + "/notes", json=note).status_code == 201
    assert b.patch(path + "/notes/1", json=note).status_code == 403
    assert a.delete(other + "/notes/1").status_code == 404
    assert (
        a.post(path + "/notes", json=dict(note, rect=[0, 0, 1, 2])).status_code == 400
    )
    assert a.patch(path + "/notes/1", json={"body": "change"}).status_code == 200
    assert a.get(path + "/notes").json[0]["body"] == "change"


def test_ai_only_with_consent_and_access(app, monkeypatch):
    a, b = client(app, "A"), client(app, "B")
    upload(a)
    monkeypatch.setenv("DOCUNEST_AI_MODEL", "test")
    monkeypatch.setenv("DOCUNEST_AI_URL", "https://example.invalid/chat")
    data = {"question": "重点", "docs": [1]}
    assert b.post("/api/ask", json=data).status_code == 404
    assert a.post("/api/ask", json=data).status_code == 400

    @contextmanager
    def stream(*args, **kwargs):
        assert "Research" in kwargs["json"]["messages"][-1]["content"]

        class Response:
            def raise_for_status(self):
                pass

            def iter_lines(self):
                yield 'data: {"choices":[{"delta":{"content":"示例"}}]}'
                yield "data: [DONE]"

        yield Response()

    monkeypatch.setattr("httpx.stream", stream)
    assert (
        a.post("/api/ask", json=dict(data, consent=True)).get_data(as_text=True)
        == "示例"
    )


def test_two_layer_graph_and_threshold(app):
    c = client(app)
    for title, tags in [
        ("第一篇", "alpha"),
        ("第二篇", "alpha beta"),
        ("第三篇", "beta"),
    ]:
        url, _ = upload(c, title)
        assert c.patch(url, json={"tags": tags, "authors": ""}).status_code == 200
    assert len(c.get("/api/graph/1").json["nodes"]) == 2
    graph = c.get("/api/graph/1?depth=2").json
    assert [n["layer"] for n in graph["nodes"]] == [0, 1, 2]
    assert graph["links"][1]["source"] == 2
    assert c.get("/api/graph/1?depth=2&threshold=99").json["links"] == []


def test_invalid_requests_and_private_progress(app):
    a, b = client(app, "A"), client(app, "B")
    url, _ = upload(a)
    share(a, b, url)
    assert (
        a.post(url + "/shares", json={"level": "admin", "days": 2}).status_code == 400
    )
    assert a.post(url + "/notes", json=[]).status_code == 400
    assert a.patch(url, json={"title": " "}).status_code == 400
    assert (
        a.post(
            url + "/reading", json={"page": 2, "open": True, "favorite": True}
        ).status_code
        == 200
    )
    assert b.get(url).json["page"] == 1
    assert b.get(url).json["favorite"] == 0
    assert b.get("/api/history").json == []
    assert b.post(url + "/presence").json == [{"name": "B"}]
    assert len(a.post(url + "/presence").json) == 2
    assert a.get("/read/1").status_code == 200


def test_thread_permissions_and_text_layer(app):
    owner, editor, viewer = [
        client(app, name) for name in ("owner", "editor", "viewer")
    ]
    path, _ = upload(owner)
    layer = path + "/pages/1/text"
    assert viewer.get(layer).status_code == 404
    link = share(owner, editor, path)
    share(owner, viewer, path, "view")
    assert "Research" in "".join(c[0] for line in viewer.get(layer).json for c in line)
    rect = [0.1, 0.1, 0.2, 0.03]
    payload = dict(
        page=1,
        kind="comment",
        body="核对数据",
        quote="Research",
        rect=rect,
        boxes=[rect],
        color="mint",
    )
    assert (
        editor.post(
            path + "/notes", json={**payload, "boxes": [[1, 1, 2, 3]]}
        ).status_code
        == 400
    )
    result = owner.post(path + "/notes", json=payload)
    thread = path + "/notes/" + str(result.json["id"]) + "/thread"
    assert viewer.post(thread, json={"body": "拒绝"}).status_code == 403
    assert editor.post(thread, json={"body": "已核实"}).status_code == 200
    note = viewer.get(path + "/notes").json[0]
    assert note["replies"][0]["body"] == "已核实"
    assert note["boxes"] == [rect] and note["quote"] == "Research"
    assert editor.post(thread, json={"done": True}).status_code == 403
    assert owner.post(thread, json={"done": True}).status_code == 200
    assert editor.post(thread, json={"body": "测试"}).status_code == 409
    assert owner.post(thread, json={"done": False}).status_code == 200
    owner.delete(link)
    assert editor.post(thread, json={"body": "撤销后"}).status_code == 404
    assert editor.get(layer).status_code == 404


def test_settings_and_recovery(app):
    a = client(app)
    b = app.test_client()
    b.environ_base["HTTP_X_DOCUNEST"] = "1"
    auth = dict(name="reader", password="fixture-password")
    assert b.post("/api/account/login", json=auth).status_code == 200
    assert len(a.get("/api/devices").json) == 2
    assert (
        a.post("/api/me/profile", json=dict(nick="小读者", bio="研究")).status_code
        == 200
    )
    assert b.get("/api/me").json["nick"] == "小读者"
    assert a.post("/api/me/prefs", json=dict(theme="bad")).status_code == 400
    assert (
        a.post("/api/me/prefs", json=dict(theme="dark", scale="width")).status_code
        == 200
    )
    assert b.get("/api/me").json["prefs"]["theme"] == "dark"
    assert (
        a.post(
            "/api/me/avatar", data={"avatar": (BytesIO(b"bad"), "a.jpg")}
        ).status_code
        == 400
    )
    with pymupdf.open() as pdf:
        buf = pdf.new_page().get_pixmap().tobytes("png")
    assert (
        a.post("/api/me/avatar", data={"avatar": (BytesIO(buf), "a.png")}).status_code
        == 200
    )
    assert b.get("/api/me/avatar").data.startswith(b"\x89PNG")
    assert (
        a.post(
            "/api/me/password", json=dict(password="bad", new="new-password")
        ).status_code
        == 403
    )
    assert (
        a.post("/api/me/password", json=dict(**auth, new="new-password")).status_code
        == 200
    )
    assert b.get("/api/me").status_code == 401
    code = a.post("/api/me/recovery", json={"password": "new-password"}).json["code"]
    change = dict(name="reader", code=code, new="final-password")
    assert b.post("/api/account/recover", json=change).status_code == 200
    assert a.get("/api/docs").status_code == 401
    assert b.post("/api/account/recover", json=change).status_code == 403
    assert (
        b.post(
            "/api/account/login", json=dict(name="reader", password="final-password")
        ).status_code
        == 200
    )


def test_batch_isolation_and_recycle(app):
    a, b = client(app, "A"), client(app, "B")
    path, data = upload(a)
    other, _ = upload(b)
    share(a, b, path)
    assert a.post("/api/folders", json={"name": "研究"}).status_code == 200
    payload = dict(folder=1, ids=[1], action="add")
    assert b.post("/api/batch", json=payload).status_code == 403
    assert a.post("/api/batch", json=payload).status_code == 200
    assert a.get("/api/folders").json[0]["docs"] == [1]
    assert (
        a.post("/api/batch", json=dict(ids=[1, 2], action="trash")).status_code == 404
    )
    assert a.get(path).status_code == 200
    assert a.post("/api/batch", json=dict(ids=[1], action="trash")).status_code == 200
    assert b.get(path).status_code == 404
    assert b.post("/api/batch", json=dict(ids=[1], action="restore")).status_code == 404
    assert a.post("/api/batch", json=dict(ids=[1], action="purge")).status_code == 400
    assert a.post("/api/batch", json=dict(ids=[1], action="restore")).status_code == 200
    assert b.get(path + "/file").data == data
    assert a.get("/api/folders").json[0]["docs"] == [1]


def test_team_and_notifications(app):
    a, b, c = [client(app, name) for name in ("A", "B", "C")]
    path, _ = upload(a)
    assert (
        b.post(path + "/team", json={"name": "C", "level": "view"}).status_code == 404
    )
    assert (
        a.post(path + "/team", json={"name": "B", "level": "annotate"}).status_code
        == 200
    )
    assert a.get("/api/sharing").json[0]["team"]
    assert (
        a.post(
            path + "/notes", json=dict(kind="comment", page=1, body="@B 请核对")
        ).status_code
        == 201
    )
    assert b.get("/api/inbox").json[0]["kind"] == "提到了你"
    assert b.post("/api/inbox", json=dict(id=0)).json[0]["seen"]
    assert b.post(path + "/notes/1/thread", json={"body": "已核对"}).status_code == 200
    assert a.get("/api/inbox").json[0]["kind"] == "回复了讨论"
    assert a.get("/api/journal").json[0]["thread"]
    assert (
        b.post("/api/bookmarks", json=dict(doc=1, page=2, label="重点")).status_code
        == 200
    )
    assert a.get("/api/bookmarks").json == []
    assert c.get("/api/inbox").json == []
    assert b.post("/api/pulse", json={"doc": 1}).status_code == 200
    assert b.get("/api/trends?period=year").json[0]["seconds"] == 15
    share(a, b, path)
    assert (
        a.post(path + "/team", json={"name": "B", "level": "view"}).status_code == 200
    )
    assert b.post(path + "/notes/1/thread", json={"body": "不可写"}).status_code == 403
    assert (
        a.post(path + "/team", json={"name": "B", "level": "blocked"}).status_code
        == 200
    )
    for url in ("inbox", "bookmarks", "trends", "journal", "docs"):
        assert b.get("/api/" + url).json == []


def test_backup_restore_and_admin(app):
    a, b = client(app, "A"), client(app, "B")
    assert b.get("/api/admin").status_code == 403
    assert b.post("/api/storage", json={"action": "create"}).status_code == 403
    assert a.get("/api/admin").status_code == 200
    assert a.post("/api/admin", json={"user": 2, "disabled": True}).status_code == 200
    assert b.get("/api/docs").status_code == 401
    path, data = upload(a)
    a.get("/")
    a.get("/")
    assert len(a.get("/api/storage").json["backups"]) == 1
    copy = a.post("/api/storage", json={"action": "create"}).json["backups"]
    name = next(r["name"] for r in copy if r["name"].startswith("manual"))
    a.delete(path)
    assert a.get(path).status_code == 404
    restore = dict(action="restore", name=name, password="fixture-password")
    assert (
        a.post("/api/storage", json=dict(restore, password="wrong")).status_code == 403
    )
    assert a.post("/api/storage", json=restore).json["restored"]
    assert a.get(path).status_code == 401
    assert (
        a.post(
            "/api/account/login", json=dict(name="A", password="fixture-password")
        ).status_code
        == 200
    )
    assert a.get(path + "/file").data == data
    assert len(a.get("/api/storage").json["backups"]) == 3


def test_personal_ai(app, monkeypatch):
    a, b = client(app, "A"), client(app, "B")
    path, _ = upload(a)
    link = share(a, b, path)
    assert (
        b.post(
            "/api/me/model", json=dict(endpoint="http://example.com", model="x")
        ).status_code
        == 400
    )
    assert (
        b.post(
            "/api/me/model",
            json=dict(
                endpoint="https://example.invalid/chat", model="x", key="test-secret"
            ),
        ).status_code
        == 200
    )
    assert "test-secret" not in b.get("/api/me").get_data(as_text=True)

    @contextmanager
    def stream(*args, **kw):
        assert kw["headers"]["Authorization"] == "Bearer test-secret"

        class Reply:
            def raise_for_status(self):
                pass

            def iter_lines(self):
                yield 'data: {"choices":[{"delta":{"content":"OK"}}]}'

        yield Reply()

    monkeypatch.setattr("httpx.stream", stream)
    assert (
        b.post(
            "/api/ask", json=dict(question="问题", docs=[1], consent=True, save=True)
        ).data
        == b"OK"
    )
    assert b.get("/api/chats").json[0]["answer"] == "OK"
    assert not a.get("/api/chats").json
    a.delete(link)
    assert b.get("/api/chats").json == []
