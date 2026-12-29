"""Static server for browser tests: the repository on a free port of 127.0.0.1, ended with the `with` block."""
import contextlib, functools, threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


class PageServer(ThreadingHTTPServer):
    request_queue_size = 128   # the default of 5 drops connections on a loaded machine: a page then runs without one of its scripts


@contextlib.contextmanager
def page_server(root):
    """Yield the base address, ending in a slash."""
    srv = PageServer(("127.0.0.1", 0), functools.partial(QuietHandler, directory=str(root)))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    try:
        yield "http://127.0.0.1:%d/" % srv.server_address[1]
    finally:
        srv.shutdown()
        srv.server_close()
