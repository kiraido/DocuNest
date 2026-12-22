import os
import runpy
import webbrowser
from http.client import HTTPConnection
from pathlib import Path

os.chdir(Path(__file__).resolve().parent)
os.environ.update(DOCUNEST_BIND="127.0.0.1", DOCUNEST_PORT="18623", DOCUNEST_OPEN="1")
conn = HTTPConnection("127.0.0.1", 18623, timeout=3)
try:
    conn.request("GET", "/")
    running = b"<title>DocuNest" in conn.getresponse().read(65536)
except OSError:
    running = False
finally:
    conn.close()
if running:
    webbrowser.open("http://127.0.0.1:18623/")
else:
    try:
        runpy.run_path("run.py", run_name="__main__")
    except KeyboardInterrupt:
        pass
    except Exception:
        import traceback
        traceback.print_exc()
        input("DocuNest 启动失败，请检查端口 18623。按回车退出。")
