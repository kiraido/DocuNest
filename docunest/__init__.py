import hashlib
import os
import secrets
import sqlite3
from pathlib import Path

from flask import Flask, abort, g, jsonify, redirect, render_template, request
from werkzeug.exceptions import HTTPException
from werkzeug.security import check_password_hash, generate_password_hash

from .db import db, now, one


def cookie_hash():
    return hashlib.sha256(request.cookies.get("nest", "").encode()).hexdigest()


def create_app(data_dir=None):
    app = Flask(__name__)
    root = Path(
        data_dir
        or os.getenv("DOCUNEST_DATA")
        or Path(__file__).resolve().parents[1] / "data"
    )
    root.mkdir(parents=True, exist_ok=True)
    app.config.update(
        DATABASE=root / "library.sqlite3",
        MAX_CONTENT_LENGTH=52 * 1024**2,
        TRUSTED_HOSTS=os.getenv("DOCUNEST_HOSTS", "localhost,127.0.0.1").split(","),
    )
    with app.app_context():
        db().executescript(
            Path(__file__).with_name("schema.sql").read_text(encoding="utf-8")
        )
        g.pop("connection").close()

    @app.teardown_appcontext
    def close(_):
        conn = g.pop("connection", None)
        if conn:
            conn.close()

    @app.after_request
    def headers(response):
        response.headers.update(
            {
                "Cache-Control": "private, no-store",
                "Referrer-Policy": "no-referrer",
                "X-Content-Type-Options": "nosniff",
                "X-Frame-Options": "DENY",
                "Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob:; object-src 'none'; base-uri 'none'",
            }
        )
        return response

    from .center import center, guard, daily, admin, keyring, recover, notify

    guard(app)

    @app.before_request
    def authenticate():
        if request.endpoint == "static":
            return
        if (
            request.method not in ("GET", "HEAD", "OPTIONS")
            and request.headers.get("X-DocuNest") != "1"
        ):
            abort(403, "请通过本站操作")
        if request.is_json and not isinstance(request.get_json(), dict):
            abort(400, "请求需要 JSON 对象")
        g.user = one(
            "SELECT id,name FROM sessions JOIN users ON users.id=sessions.user JOIN profiles p ON p.user=users.id AND p.disabled=0 "
            "WHERE token=? AND expires>?",
            cookie_hash(),
            now(),
        )
        if (
            request.path.startswith("/api/")
            and request.endpoint != "account"
            and not g.user
        ):
            abort(401, "请重新登录")

    @app.errorhandler(HTTPException)
    def error(e):
        return jsonify(error=e.description), e.code

    @app.post("/api/account/<action>")
    def account(action):
        if action == "recover":
            return recover(request.get_json())
        if action == "logout":
            keyring().pop(cookie_hash(), None)
            with db():
                db().execute("DELETE FROM sessions WHERE token=?", (cookie_hash(),))
            response = jsonify(ok=True)
            response.delete_cookie("nest")
            return response
        if action not in ("register", "login"):
            abort(404)
        data = request.get_json()
        name, password = data.get("name"), data.get("password")
        if (
            not isinstance(name, str)
            or not 1 <= len(name.strip()) <= 50
            or not isinstance(password, str)
            or not 8 <= len(password) <= 256
        ):
            abort(400, "请填写用户名和 8 至 256 位密码")
        name = name.strip()
        if action == "register":
            try:
                with db():
                    db().execute(
                        "INSERT INTO users(name,password) VALUES(?,?)",
                        (name, generate_password_hash(password)),
                    )
            except sqlite3.IntegrityError:
                abort(409, "用户名已存在")
        user = one("SELECT * FROM users WHERE name=?", name)
        if (
            not user
            or one("SELECT disabled FROM profiles WHERE user=?", user["id"])[0]
            or not check_password_hash(user["password"], password)
        ):
            abort(401, "用户名或密码错误")
        token = secrets.token_urlsafe(32)
        age = 7 * 86400
        with db():
            db().execute(
                "DELETE FROM sessions WHERE expires<=? OR token=?",
                (now(), cookie_hash()),
            )
            db().execute(
                "INSERT INTO sessions VALUES(?,?,?)",
                (hashlib.sha256(token.encode()).hexdigest(), user["id"], now() + age),
            )
            db().execute(
                "INSERT INTO devices VALUES(?,?,?)",
                (
                    hashlib.sha256(token.encode()).hexdigest(),
                    request.user_agent.string[:180],
                    now(),
                ),
            )
            db().execute(
                "INSERT INTO events(user,action,stamp) VALUES(?,?,?)",
                (user["id"], "注册" if action == "register" else "登录", now()),
            )
        response = jsonify(ok=True)
        response.set_cookie(
            "nest",
            token,
            httponly=True,
            samesite="Lax",
            secure=request.is_secure,
            max_age=age,
        )
        return response

    @app.get("/")
    @app.get("/s/<code>")
    @app.get("/read/<int:doc>")
    def home(code=None, doc=None):
        if not g.user:
            return render_template("login.html")
        if code:
            share = one(
                "SELECT * FROM shares WHERE code=? AND (expires IS NULL OR expires>?)",
                code,
                now(),
            )
            if (
                not share
                or one("SELECT 1 FROM trash WHERE doc=?", share["doc"])
                or one(
                    "SELECT 1 FROM grants WHERE doc=? AND user=? AND level='blocked'",
                    share["doc"],
                    g.user["id"],
                )
            ):
                return render_template("expired.html"), 410
            with db():
                joined = db().execute(
                    "INSERT OR IGNORE INTO members VALUES(?,?)", (g.user["id"], code)
                )
                if joined.rowcount:
                    notify(
                        share["doc"],
                        None,
                        "",
                        "通过链接加入了文献",
                        {one("SELECT owner FROM docs WHERE id=?", share["doc"])[0]},
                    )
            return redirect(f"/read/{share['doc']}")
        if not doc and admin():
            try:
                daily()
            except (sqlite3.Error, OSError):
                app.logger.exception("Automatic backup failed")
        return render_template(
            "index.html",
            doc=doc,
            user=g.user,
            ai_enabled=bool(
                os.getenv("DOCUNEST_AI_URL") and os.getenv("DOCUNEST_AI_MODEL")
            ),
        )

    from .collaboration import collaboration
    from .insights import insights
    from .library import library

    for bp in (library, collaboration, insights, center):
        app.register_blueprint(bp)
    return app
