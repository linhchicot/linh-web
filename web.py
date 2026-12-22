#!/usr/bin/env python3
"""CLI: health|get_tabs|get_page_text [n]|get_links|get_forms|extract_article [n]
 navigate <url>|open_tab <url>|click_selector <css>|type_selector <css> <text> [--submit]
 wait_for_selector <css> [timeout_ms]|fill_form '<json fields>'|submit_form [css]
 scroll [pages]|screenshot_small [outfile]|upload_file <path> [selector]"""
import json, sys, urllib.request, base64, os, mimetypes
sys.stdout.reconfigure(encoding="utf-8", errors="replace")
BASE = "http://127.0.0.1:8792"
def resolve_upload_path(path, env=None):
    """Return realpath of `path` if under the upload root, else SystemExit.

    Root is $LINH_WEB_UPLOAD_ROOT, defaulting to the current directory.
    realpath+commonpath (not a string prefix) so `../` traversal, symlink
    escapes, and sibling folders sharing a name prefix are all rejected.
    """
    env = os.environ if env is None else env
    root = os.path.realpath(env.get("LINH_WEB_UPLOAD_ROOT") or os.getcwd())
    p = os.path.realpath(path)
    try:
        inside = os.path.commonpath([p, root]) == root
    except ValueError:  # e.g. different Windows drives
        inside = False
    if not inside:
        raise SystemExit(f"path must be under {root} (set LINH_WEB_UPLOAD_ROOT)")
    return p
def call(path, data=None):
    req = urllib.request.Request(BASE+path,
        data=json.dumps(data).encode() if data else None,
        headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read())
if __name__ == "__main__":
    a = sys.argv[1:]
    if not a or a[0] == "health":
        print(json.dumps(call("/health"), ensure_ascii=False, indent=1)); sys.exit()
    cmd = {"cmd": a[0]}
    if a[0] in ("get_page_text","extract_article") and len(a) > 1: cmd["limit"] = int(a[1])
    if a[0] in ("navigate","open_tab"): cmd["url"] = a[1]
    if a[0] in ("click_selector",): cmd["selector"] = a[1]
    if a[0] == "wait_for_selector":
        cmd["selector"] = a[1]
        if len(a) > 2: cmd["timeout"] = int(a[2])
    if a[0] == "fill_form": cmd["fields"] = json.loads(a[1])
    if a[0] == "submit_form" and len(a) > 1: cmd["selector"] = a[1]
    if a[0] == "scroll": cmd["pages"] = float(a[1]) if len(a) > 1 else 1
    if a[0] == "upload_file":
        # upload_file <path> [selector]; path must be under
        # $LINH_WEB_UPLOAD_ROOT (default: current directory)
        if len(a) < 2: raise SystemExit("usage: upload_file <path> [selector]")
        p = resolve_upload_path(a[1])
        data=open(p,"rb").read()
        if len(data)>20*1024*1024: raise SystemExit("file >20MB")
        cmd.update(filename=os.path.basename(p),mime=mimetypes.guess_type(p)[0] or "application/octet-stream",
                   dataBase64=base64.b64encode(data).decode())
        if len(a)>2: cmd["selector"]=a[2]
    if a[0] == "type_selector":
        cmd["selector"], cmd["text"] = a[1], a[2]
        cmd["submit"] = "--submit" in a
    out = call("/cmd", cmd)
    if a[0] == "screenshot_small" and out.get("ok"):
        data = out["result"].pop("dataUrl","")
        path = a[1] if len(a) > 1 else "shot-small.jpg"
        open(path,"wb").write(base64.b64decode(data.split(",",1)[1]))
        out["result"]["saved"] = path
    print(json.dumps(out, ensure_ascii=False, indent=1))
