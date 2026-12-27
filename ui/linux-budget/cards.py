"""cards.py <url>: opens the app's Settings in WebKitGTK and answers the code it is sent, one JSON line each way:
{"size": [w, h], "storage": {...}} opens Settings afresh in a window of that size, {"js": code} runs it (it returns a
string), {"resize": [w, h]} sizes the window with Settings left open, {"picture": path} saves the window. Used by cards.mjs. The same needs as page.py."""
import json, os, sys, time

os.environ["GIO_USE_PROXY_RESOLVER"] = "dummy"  # see page.py
import gi
gi.require_version("Gdk", "3.0")
gi.require_version("Gtk", "3.0")
gi.require_version("WebKit2", "4.1")
from gi.repository import Gdk, GLib, Gtk, WebKit2

# Never on somebody's desktop: X11 alone, on the display xvfb-run made.
if os.environ.get("GDK_BACKEND") != "x11" or "WAYLAND_DISPLAY" in os.environ:
    sys.exit("cards.py: run it through cards.mjs, which gives it a virtual screen")

URL = sys.argv[1]
window, view = Gtk.Window(), WebKit2.WebView()
window.add(view)
window.show_all()


def spin(done, seconds, what):
    end = time.monotonic() + seconds
    timer = GLib.timeout_add(20, lambda: True)
    try:
        while not done():
            Gtk.main_iteration()
            if time.monotonic() > end:
                raise TimeoutError(f"{what} did not finish within {seconds} s")
    finally:
        GLib.source_remove(timer)


def load(url):
    state = []
    at = view.connect("load-changed", lambda _v, e: e == WebKit2.LoadEvent.FINISHED and state.append(1))
    view.load_uri(url)
    spin(lambda: state, 60, f"loading {url}")
    view.disconnect(at)


def ask(code):
    got = []

    def answered(v, result):
        try:
            got.append((v.call_async_javascript_function_finish(result).to_string(), None))
        except GLib.Error as e:
            got.append((None, e.message))
    view.call_async_javascript_function("return await " + code, -1, None, None, None, None, answered)
    spin(lambda: got, 300, "a question")
    if got[0][1]:
        raise RuntimeError(got[0][1])
    return got[0][0]


READY = """(async () => {
  for (let i = 0; i < 200 && !document.querySelector('.settings-tabs [role=tab]'); i++) await new Promise((r) => setTimeout(r, 100))
  await new Promise((r) => setTimeout(r, 800))
  return JSON.stringify([innerWidth, innerHeight, [...document.querySelectorAll('[role=dialog]')].filter((d) => d.offsetHeight).length]) })()"""
SIZED = """(async () => {
  for (let i = 0; i < 200 && !(innerWidth === %d && innerHeight === %d); i++) await new Promise((r) => setTimeout(r, 25))
  return JSON.stringify([innerWidth, innerHeight]) })()"""
print(json.dumps({"engine": f"WebKitGTK {WebKit2.get_major_version()}.{WebKit2.get_minor_version()}.{WebKit2.get_micro_version()}"}), flush=True)
for line in sys.stdin:
    q = json.loads(line)
    try:
        if "size" in q:
            window.resize(*q["size"])
            load(URL + "blank")
            ask("(() => { localStorage.clear(); for (const [k, v] of Object.entries(%s)) localStorage.setItem(k, v); return '1' })()" % json.dumps(q["storage"]))
            load(URL + "index.html#settings")
            a = json.loads(ask(READY))
            if a != [*q["size"], 0]:
                raise RuntimeError(f"wanted a window of {q['size']} with no dialog over it, got {a}")
        elif "resize" in q:
            window.resize(*q["resize"])
            a = json.loads(ask(SIZED % tuple(q["resize"])))
            if a != q["resize"]:
                raise RuntimeError(f"wanted a window of {q['resize']}, got {a}")
        elif "picture" in q:
            w = window.get_window()
            Gdk.pixbuf_get_from_window(w, 0, 0, w.get_width(), w.get_height()).savev(q["picture"], "png", [], [])
            a = None
        else:
            a = json.loads(ask(q["js"]))
        print(json.dumps({"got": a}), flush=True)
    except Exception as e:
        print(json.dumps({"broken": f"{type(e).__name__}: {e}"}), flush=True)
