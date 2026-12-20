#!/usr/bin/env python3
"""Linh Web bridge v0.3: websocket push + polling fallback, 127.0.0.1 only.
CLI POSTs /cmd, waits on Event. Extension holds ws://127.0.0.1:8792/ws,
commands pushed instantly; WS down -> /poll + POST /result (v0.2 path).
Stdlib-only RFC6455. Boss toggle in popup; disabled refused there.
Logged to bridge.log. No auto-approve."""
import base64, hashlib, json, os, select, socket, struct, threading, time, uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs
HERE = os.path.dirname(os.path.abspath(__file__))
LOG = os.path.join(HERE, "bridge.log")
queue, results, inflight, events, lock = [], {}, {}, {}, threading.Lock()
REQUEUE_AFTER, MAX_DELIVERIES = 10, 3
state = {"last_poll": 0, "last_ws": 0, "enabled": None}
ws_clients = set()

def log(a, d=""):
    with open(LOG, "a", encoding="utf-8") as f:
        f.write(f"{time.strftime('%Y-%m-%d %H:%M:%S')} {a} {d}\n")

def deliver_mark(cmd, src):
    rec = inflight.get(cmd["id"], {"cmd": cmd, "deliveries": 0})
    rec["deliveries"] += 1; rec["deadline"] = time.time() + REQUEUE_AFTER
    inflight[cmd["id"]] = rec
    log("deliver", f"{cmd['id']} src={src} try={rec['deliveries']}")

def push_ws(cmd):
    with lock: clients = list(ws_clients)
    for c in clients:
        try:
            c.send_text(json.dumps(cmd, ensure_ascii=False))
            with lock: deliver_mark(cmd, "ws")
            return True
        except Exception: c.close()
    return False

def store_result(data, src):
    with lock:
        results[data["id"]] = data; inflight.pop(data["id"], None)
        ev = events.get(data["id"])
    log("result", f"{data['id']} ok={data.get('ok')} via={src}")
    if ev: ev.set()

def requeue_expired():
    now = time.time()
    with lock:
        for cid, rec in list(inflight.items()):
            if now > rec["deadline"]:
                del inflight[cid]
                if rec["deliveries"] < MAX_DELIVERIES and cid not in results:
                    queue.insert(0, rec["cmd"]); log("requeue", f"{cid} delivery {rec['deliveries']} lost")
                else:
                    results[cid] = {"id": cid, "ok": False, "error": "extension took command but never returned result"}
                    log("lost", cid)
                    ev = events.get(cid)
                    if ev: ev.set()
    while True:
        with lock: cmd = queue[0] if queue and ws_clients else None
        if not cmd or not push_ws(cmd): break
        with lock:
            if cmd in queue: queue.remove(cmd)

class WSConn:
    def __init__(self, conn):
        self.conn = conn; self.send_lock = threading.Lock(); self.alive = True
    def send_frame(self, opcode, payload=b""):
        if isinstance(payload, str): payload = payload.encode()
        n = len(payload)
        hdr = struct.pack("!BB", 0x80|opcode, n) if n < 126 else \
              struct.pack("!BBH", 0x80|opcode, 126, n) if n < 65536 else \
              struct.pack("!BBQ", 0x80|opcode, 127, n)
        with self.send_lock: self.conn.sendall(hdr + payload)
    def send_text(self, t): self.send_frame(0x1, t)
    def close(self):
        self.alive = False
        with lock: ws_clients.discard(self)
        try: self.conn.close()
        except Exception: pass
    def _rx(self, n):
        buf = b""
        while len(buf) < n:
            chunk = self.conn.recv(n - len(buf))
            if not chunk: raise ConnectionError("ws closed")
            buf += chunk
        return buf
    def run(self):
        frag = b""
        try:
            while self.alive:
                b1, b2 = self._rx(2)
                fin, opcode = b1 & 0x80, b1 & 0x0F
                masked, ln = b2 & 0x80, b2 & 0x7F
                if ln == 126: ln = struct.unpack("!H", self._rx(2))[0]
                elif ln == 127: ln = struct.unpack("!Q", self._rx(8))[0]
                mask = self._rx(4) if masked else b""
                payload = self._rx(ln) if ln else b""
                if masked: payload = bytes(c ^ mask[i % 4] for i, c in enumerate(payload))
                state["last_ws"] = time.time()
                if opcode == 0x8: break
                if opcode == 0x9: self.send_frame(0xA, payload); continue
                if opcode == 0xA: continue
                frag += payload
                if not fin: continue
                msg, frag = frag, b""
                try: data = json.loads(msg.decode("utf-8", "replace"))
                except Exception: continue
                t = data.get("type")
                if t == "hello":
                    state["enabled"] = bool(data.get("enabled"))
                    log("ws-hello", f"enabled={state['enabled']}"); requeue_expired()
                elif t == "result": store_result(data, "ws")
                elif t == "ping": self.send_text(json.dumps({"type": "pong"}))
        except Exception: pass
        finally:
            was = self in ws_clients; self.close()
            if was:
                log("ws-close", f"clients={len(ws_clients)}")
                with lock:
                    for rec in inflight.values():
                        rec["deadline"] = min(rec["deadline"], time.time() + 2)

def ws_pinger():
    while True:
        time.sleep(20)
        with lock: clients = list(ws_clients)
        for c in clients:
            try: c.send_frame(0x9, b"linh")
            except Exception: c.close()

class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def reply(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code); self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Private-Network", "true")
        self.end_headers(); self.wfile.write(body)
    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET,POST,OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Private-Network", "true")
        self.end_headers()
    def read_json(self):
        n = int(self.headers.get("Content-Length") or 0)
        return json.loads(self.rfile.read(n) or b"{}")
    def do_GET(self):
        u = urlparse(self.path); q = {k: v[0] for k, v in parse_qs(u.query).items()}
        if u.path == "/ws" and (self.headers.get("Upgrade") or "").lower() == "websocket":
            key = self.headers.get("Sec-WebSocket-Key") or ""
            accept = base64.b64encode(hashlib.sha1((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode()).digest()).decode()
            self.send_response(101); self.send_header("Upgrade", "websocket")
            self.send_header("Connection", "Upgrade"); self.send_header("Sec-WebSocket-Accept", accept)
            self.end_headers(); self.close_connection = True
            conn = WSConn(self.connection)
            with lock: ws_clients.add(conn)
            state["last_ws"] = time.time(); log("ws-open", f"clients={len(ws_clients)}")
            conn.run(); return
        if u.path == "/health":
            age = time.time() - state["last_poll"]
            return self.reply(200, {"ok": True, "extension_seen": bool(ws_clients) or age < 12,
                "transport": "ws" if ws_clients else "poll", "ws_clients": len(ws_clients),
                "last_poll_age_s": round(age, 1), "last_ws_age_s": round(time.time()-state["last_ws"], 1),
                "enabled": state["enabled"], "queued": len(queue), "inflight": len(inflight)})
        if u.path == "/poll":
            state["enabled"] = q.get("enabled") == "1"
            deadline = time.time() + min(float(q.get("wait", 0)), 25)
            while True:
                state["last_poll"] = time.time(); requeue_expired()
                try:
                    r, _, _ = select.select([self.connection], [], [], 0)
                    if r and self.connection.recv(1, socket.MSG_PEEK) == b"": return
                except Exception: return
                with lock:
                    cmd = queue.pop(0) if queue else None
                    if cmd: deliver_mark(cmd, q.get("src", "?"))
                if cmd: return self.reply(200, cmd)
                if time.time() >= deadline: return self.reply(200, {})
                time.sleep(0.1)
        return self.reply(404, {"error": "unknown path"})
    def do_POST(self):
        u = urlparse(self.path)
        try:
            data = self.read_json()
            if u.path == "/result":
                store_result(data, "http"); return self.reply(200, {"ok": True})
            if u.path == "/cmd":
                cid = uuid.uuid4().hex[:12]; cmd = {"id": cid, **data}
                ev = threading.Event()
                with lock: events[cid] = ev
                log("cmd", f"{cid} {data.get('cmd')} {str(data)[:160]}")
                if not push_ws(cmd):
                    with lock: queue.append(cmd)
                deadline = time.time() + float(data.get("timeout", 30))
                while time.time() < deadline:
                    if ev.wait(1.0): break
                    requeue_expired()
                with lock:
                    events.pop(cid, None)
                    if cid in results: return self.reply(200, results.pop(cid))
                    queue[:] = [c for c in queue if c["id"] != cid]; inflight.pop(cid, None)
                return self.reply(504, {"ok": False, "error": "timeout: extension not connected or Boss toggle off"})
            return self.reply(404, {"error": "unknown path"})
        except Exception as e:
            return self.reply(500, {"ok": False, "error": str(e)})

if __name__ == "__main__":
    log("start", "port 8792 ws+poll v0.3")
    print("Linh Web bridge on 127.0.0.1:8792 (ws+poll)")
    threading.Thread(target=ws_pinger, daemon=True).start()
    ThreadingHTTPServer(("127.0.0.1", 8792), H).serve_forever()
