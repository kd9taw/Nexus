"""page.py <url> <plan.json> <out folder>: drives the app in WebKitGTK, the engine Nexus runs in on Linux, and records.

It does not judge (judge.mjs does). One JSON line per step on standard output. Needs an X display, and python3-gi with
gir1.2-webkit2-4.1 from the distribution: no other dependency.

Processor time comes from the kernel's own nanosecond count of the page process (/proc/<pid>/task/*/schedstat): time
it really ran, so waiting for a busy machine is not in it."""
import json, os, sys, time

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
        self.window.add(self.view)
        self.window.show_all()
        self.ended = None
        self.view.connect("web-process-terminated", lambda _v, why: setattr(self, "ended", why.value_nick))
        self.asked, self.worst = None, (0, 0)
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


def main():
    # Which engine on which system and processor: limits set on one are read against another only by knowing both. And
    # where the window opens, which judge.mjs requires to be the virtual screen alone.
    say(step="engine", webkit=f"{WebKit2.get_major_version()}.{WebKit2.get_minor_version()}.{WebKit2.get_micro_version()}",
        cpus=os.cpu_count(), load=os.getloadavg()[0], system=field("/etc/os-release", "PRETTY_NAME", "="),
        cpu=field("/proc/cpuinfo", "model name", ":"), display=os.environ.get("DISPLAY"), gdk=os.environ.get("GDK_BACKEND"),
        wayland=os.environ.get("WAYLAND_DISPLAY"))
    page = Page()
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
                say(step="phase", name=name, before=before, after=look("after"), memory=page.memory(), colours=page.picture(name), **cost)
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
