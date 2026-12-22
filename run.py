import os
import threading
import webbrowser

from waitress import create_server

from docunest import create_app

if __name__ == "__main__":
    host = os.getenv("DOCUNEST_BIND", "127.0.0.1")
    port = int(os.getenv("DOCUNEST_PORT", "18623"))
    server = create_server(
        create_app(),
        host=host,
        port=port,
        threads=6,
        max_request_body_size=54 * 1024**2,
    )
    url = f"http://127.0.0.1:{port}"
    print(f"DocuNest  {url}   Ctrl+C to stop", flush=True)
    if os.getenv("DOCUNEST_OPEN", "1") == "1":
        threading.Timer(0.6, webbrowser.open, args=[url]).start()
    server.run()
