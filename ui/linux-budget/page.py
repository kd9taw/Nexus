"""page.py <url> <plan.json> <out folder>: drives the app in WebKitGTK, the engine Nexus runs in on Linux, and records.

It does not judge (judge.mjs does). One JSON line per step on standard output. Needs an X display, and python3-gi with
gir1.2-webkit2-4.1 from the distribution: no other dependency.

Processor time comes from the kernel's own nanosecond count of the page process (/proc/<pid>/task/*/schedstat): time
it really ran, so waiting for a busy machine is not in it.

Memory is read after a full garbage collection, run through the page's own inspector: read without one, the same work
read anywhere from 700 to 1,170 MB on a busy machine, by where the reading fell in the collector's cycle."""
import base64, json, os, re, socket, struct, sys, time

# The inspector's local server, on a free port of this machine alone: no page script can start a collection, the
# inspector's Heap.gc can. It must be set before WebKit starts.
with socket.socket() as s:
    s.bind(("127.0.0.1", 0))
    INSPECTOR = s.getsockname()[1]
os.environ["WEBKIT_INSPECTOR_HTTP_SERVER"] = f"127.0.0.1:{INSPECTOR}"
# With that server on and NO_AT_BRIDGE set (run.mjs sets it), making the WebView hung in the system's proxy lookup, in
# every try here, with or without a session bus. The page is on 127.0.0.1 and needs no proxy: GLib's own direct one.
os.environ["GIO_USE_PROXY_RESOLVER"] = "dummy"

import gi
gi.require_version("Gdk", "3.0")
gi.require_version("Gtk", "3.0")
gi.require_version("WebKit2", "4.1")
from gi.repository import Gdk, GLib, Gtk, WebKit2

URL, PLAN, OUT = sys.argv[1], json.load(open(sys.argv[2])), sys.argv[3]


class Stuck(Exception):
    pass


def say(**line):
    print(json.dumps(line), flush=True)


def read(path):
    try:
        with open(path) as f:
            return f.read()
    except OSError:
        return ""


def page_process():
    mine = [os.getpid()]
    for pid in mine:
        for task in os.listdir(f"/proc/{pid}/task"):
            mine += map(int, read(f"/proc/{pid}/task/{task}/children").split())
    found = [p for p in mine if read(f"/proc/{p}/comm").startswith("WebKitWebProces")]
    if len(found) != 1:
        raise RuntimeError(f"expected one page process, found {len(found)}")
    return found[0]


class Page:
    def __init__(self):
        self.window = Gtk.Window()
        self.window.set_default_size(1920, 1080)
        self.view = WebKit2.WebView()
        self.view.get_settings().set_enable_developer_extras(True)  # the inspector, for collect()
        self.window.add(self.view)
        self.window.show_all()
        self.ended = None
        self.view.connect("web-process-terminated", lambda _v, why: setattr(self, "ended", why.value_nick))
        self.asked, self.worst = None, (0, 0)
        self.sock, self.buf = None, bytearray()
        GLib.timeout_add(100, self.ping)

    def spin(self, done, seconds, what):
        end = time.monotonic() + seconds
        timer = GLib.timeout_add(50, lambda: True)
        try:
            while not done():
                Gtk.main_iteration()
                if self.ended:
                    raise RuntimeError(f"the page process ended: {self.ended}")
                if time.monotonic() > end:
                    raise TimeoutError(f"{what} did not finish within {seconds} s")
        finally:
            GLib.source_remove(timer)

    def load(self, url):
        state = []
        ids = [self.view.connect("load-changed", lambda _v, e: e == WebKit2.LoadEvent.FINISHED and state.append(1)),
               self.view.connect("load-failed", lambda _v, _e, uri, err: state.append(f"{uri}: {err.message}"))]
        self.view.load_uri(url)
        self.spin(lambda: state, 60, f"loading {url}")
        for i in ids:
            self.view.disconnect(i)
        if state[0] != 1:
            raise RuntimeError(f"did not load: {state[0]}")

    def ask(self, code, seconds, what):
        """Run `code` (an async function's body) in the page and return its answer."""
        got = []

        def answered(view, result):
            try:
                got.append((view.call_async_javascript_function_finish(result).to_string(), None))
            except GLib.Error as e:
                got.append((None, e.message))
        self.view.call_async_javascript_function(code, -1, None, None, None, None, answered)
        self.spin(lambda: got, seconds, what)
        if got[0][1]:
            raise RuntimeError(f"the page answered with an error: {got[0][1]}")
        return got[0][0]

    def cpu(self):
        """Seconds of processor time of the page's main thread, and of its whole process."""
        ran = lambda t: int((read(f"/proc/{self.pid}/task/{t}/schedstat") or "0").split()[0]) / 1e9
        fields = read(f"/proc/{self.pid}/stat").rsplit(")", 1)[1].split()
        return ran(self.pid), (int(fields[11]) + int(fields[12])) / os.sysconf("SC_CLK_TCK")

    def memory(self):
        return int(read(f"/proc/{self.pid}/statm").split()[1]) * os.sysconf("SC_PAGE_SIZE") / 1048576

    def receive(self):
        """Whatever the inspector has sent so far, into self.buf; False once it has closed."""
        try:
            data = self.sock.recv(1 << 16)
        except BlockingIOError:
            return True
        self.buf.extend(data)
        return bool(data)

    def talk(self, request, done, what):
        """A new connection to the inspector's server, `request` sent, its answer read until `done()`. This process
        serves the inspector itself, so every wait here turns the main loop."""
        self.sock = socket.create_connection(("127.0.0.1", INSPECTOR), timeout=10)
        self.sock.setblocking(False)
        self.sock.sendall(request)
        self.buf = bytearray()
        self.spin(lambda: not self.receive() or done(), 30, what)

    def index(self):
        """The inspector server's own page, which names one socket per window."""
        try:
            self.talk(b"GET / HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n", lambda: b"</html>" in self.buf, "the inspector's index")
        finally:
            if self.sock:
                self.sock.close()
        return self.buf.decode(errors="replace")

    def collect(self):
        """Memory of the page process before and after a full garbage collection, in MB. After is the least over the
        next three seconds, the time the freed pages take to go back to the system. The collection is asked of the
        page's inspector over its WebSocket."""
        before = self.memory()
        self.sock, got = None, []

        def messages():
            """The whole text frames received so far (a server's frames are not masked)."""
            buf, out = self.buf, []
            while len(buf) >= 2:
                n, at = buf[1] & 127, 2
                if n == 126:
                    n, at = struct.unpack(">H", buf[2:4])[0], 4
                elif n == 127:
                    n, at = struct.unpack(">Q", buf[2:10])[0], 10
                if len(buf) < at + n:
                    break
                if buf[0] & 15 == 1:
                    out.append(json.loads(bytes(buf[at:at + n])))
                del buf[:at + n]
            return out

        def until(test, what):
            def done():
                if not self.receive():
                    raise RuntimeError(f"the inspector closed the socket while waiting for {what}")
                got.extend(r for r in map(test, messages()) if r)
                return got
            self.spin(done, 30, what)
            first = got[0]
            got.clear()
            return first

        try:
            paths = set(re.findall(r"/socket/\d+/\d+/WebPage", self.index()))
            if len(paths) != 1:
                raise RuntimeError(f"the inspector's index named {len(paths)} pages, not one")
            key = base64.b64encode(os.urandom(16)).decode()
            self.talk(f"GET {paths.pop()} HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                      f"Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n".encode(), lambda: b"\r\n\r\n" in self.buf, "the inspector's socket")
            head, _, rest = bytes(self.buf).partition(b"\r\n\r\n")
            status = head.split(b"\r\n")[0].decode(errors="replace")
            if " 101 " not in status:
                raise RuntimeError(f"the inspector refused the socket: {status}")
            self.buf[:] = rest
            # The page announces itself first, then its frames; Heap.gc is the page's.
            target = until(lambda m: m.get("method") == "Target.targetCreated" and m["params"]["targetInfo"]["type"] == "page"
                           and m["params"]["targetInfo"]["targetId"], "the inspector's page")
            payload, mask = json.dumps({"id": 1, "method": "Target.sendMessageToTarget", "params": {"targetId": target,
                                        "message": json.dumps({"id": 2, "method": "Heap.gc"})}}).encode(), os.urandom(4)
            size = bytes([0x80 | len(payload)]) if len(payload) < 126 else bytes([0xFE]) + struct.pack(">H", len(payload))
            self.sock.sendall(bytes([0x81]) + size + mask + bytes(b ^ mask[i % 4] for i, b in enumerate(payload)))
            answer = until(lambda m: m.get("method") == "Target.dispatchMessageFromTarget" and json.loads(m["params"]["message"]), "the collection")
            if answer.get("id") != 2 or "error" in answer:
                raise RuntimeError(f"the collection was refused: {answer}")
        finally:
            if self.sock:
                self.sock.close()
        after, end = self.memory(), time.monotonic() + 3
        while (now := time.monotonic()) < end:
            self.spin(lambda: time.monotonic() >= now + 0.25, 5, "a moment")
            after = min(after, self.memory())
        return before, after

    def ping(self):
        """Ask a trivial question ten times a second; the longest wait is the longest pause, in processor time of the
        main thread (a busy machine does not lengthen it) and in plain seconds."""
        if self.asked is None and getattr(self, "pid", None):
            self.asked = (self.cpu()[0], time.monotonic())

            def answered(view, result):
                try:
                    view.evaluate_javascript_finish(result)
                except GLib.Error:
                    pass
                cpu, wall = self.cpu()[0] - self.asked[0], time.monotonic() - self.asked[1]
                self.worst = (max(self.worst[0], cpu), max(self.worst[1], wall))
                self.asked = None
            self.view.evaluate_javascript("1", -1, None, None, None, answered)
        return True

    def picture(self, name):
        """Save what the window shows and say how many colours it holds: one or two is an empty window."""
        w = self.window.get_window()
        pic = Gdk.pixbuf_get_from_window(w, 0, 0, w.get_width(), w.get_height())
        pic.savev(os.path.join(OUT, name + ".png"), "png", [], [])
        data, n = pic.get_pixels(), pic.get_n_channels()
        return len({bytes(data[i:i + 3]) for i in range(0, len(data) - 3, n * 97)})


def field(path, key, sep):
    """The value of the first `key<sep>value` line of a file, or '?'."""
    for line in read(path).splitlines():
        k, _, v = line.partition(sep)
        if k.strip() == key:
            return v.strip().strip('"')
    return "?"


def started():
    """The window, with its inspector's server answering on INSPECTOR. The port was free when chosen, but on a busy
    machine another process can take it before WebKit binds it (seen once here: "Address already in use"), and then
    no collection could run: start again, on a new port, at most twice, before anything is measured."""
    page = Page()
    try:
        if "Inspectable targets" in page.index():
            return page
    except (OSError, TimeoutError):
        pass
    tries = int(os.environ.get("LINUX_BUDGET_INSPECTOR_TRIES", "1"))
    if tries >= 3:
        raise RuntimeError(f"the inspector's server did not answer on 127.0.0.1:{INSPECTOR}, three ports tried")
    os.environ["LINUX_BUDGET_INSPECTOR_TRIES"] = str(tries + 1)
    for task in os.listdir(f"/proc/{os.getpid()}/task"):  # WebKit's own helpers, which would outlive the exec as children
        for child in read(f"/proc/{os.getpid()}/task/{task}/children").split():
            os.kill(int(child), 9)
    os.execv(sys.executable, [sys.executable] + sys.argv)


def main():
    # Which engine on which system and processor: limits set on one are read against another only by knowing both. And
    # where the window opens, which judge.mjs requires to be the virtual screen alone.
    page = started()
    say(step="engine", webkit=f"{WebKit2.get_major_version()}.{WebKit2.get_minor_version()}.{WebKit2.get_micro_version()}",
        cpus=os.cpu_count(), load=os.getloadavg()[0], system=field("/etc/os-release", "PRETTY_NAME", "="),
        cpu=field("/proc/cpuinfo", "model name", ":"), display=os.environ.get("DISPLAY"), gdk=os.environ.get("GDK_BACKEND"),
        wayland=os.environ.get("WAYLAND_DISPLAY"))
    page.load(URL + "blank")
    page.pid = page_process()

    def measured(code, seconds, what):
        """Run `code`; its answer and what it cost. A step the page does not finish in time raises Stuck with the same numbers:
        they tell a page that is busy from one that waits for something that never comes."""
        page.worst = (0, 0)
        (main0, all0), t0 = page.cpu(), time.monotonic()
        answer = late = None
        try:
            answer = page.ask(code, seconds, what)
        except TimeoutError as e:
            late = str(e)
        (main1, all1), t1 = page.cpu(), time.monotonic()
        if page.asked:  # a question still open is a pause still going on
            page.worst = (max(page.worst[0], main1 - page.asked[0]), max(page.worst[1], t1 - page.asked[1]))
        cost = dict(main=main1 - main0, all=all1 - all0, wall=t1 - t0, pause=page.worst[0], pause_wall=page.worst[1],
                    load=os.getloadavg()[0])
        if late:
            raise Stuck(late, cost)
        return answer, cost

    def calibrate():
        for _ in range(PLAN["calibrations"]):
            say(step="calibration", **measured(PLAN["calibration"], 120, "the calibration")[1])

    def app(phases):
        page.load(URL + "blank")
        page.ask(PLAN["storage"], 10, "the storage")
        page.load(URL + "index.html#operate")
        for phase in phases:
            name, seconds = phase["name"], phase["seconds"]
            look = lambda when: json.loads(measured("return __lb.look()", seconds, f"counting what is on the page {when} '{name}'")[0])
            before = None
            try:
                measured(phase["open"], seconds, f"opening '{name}'")
                before = look("before")
                cost = measured(phase["work"], seconds, f"the work of '{name}'")[1]
                after, colours = look("after"), page.picture(name)
                memory_raw, memory = page.collect()
                say(step="phase", name=name, before=before, after=after, memory=memory, memory_raw=memory_raw, colours=colours, **cost)
            except Stuck as e:
                page.picture(name)
                say(step="stuck", name=name, why=e.args[0], before=before, **e.args[1])
                return False  # nothing after it would mean anything
        return True

    # The calibration stands on both sides of what it is compared with: one side alone followed the machine's mood.
    # The control comes last and in an app of its own, because the page it freezes is good for nothing afterwards.
    calibrate()
    if app(PLAN["phases"]):
        page.load(URL + "blank")
        calibrate()
        app([PLAN["control"]])
    say(step="finished")


try:
    main()
except Exception as e:
    say(step="broken", why=f"{type(e).__name__}: {e}")
    sys.exit(2)
