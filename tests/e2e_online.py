"""E2E: lokale API + statische Seiten (gleiche Herkunft), Timo im Browser, Lena über die API.
Start: python e2e_online.py <repo>  → schreibt Zugang in e2e_info.json, läuft bis Strg+C."""
import http.client, http.server, json, os, re, sys, tempfile, threading, time
REPO = sys.argv[1]
sys.path.insert(0, os.path.join(REPO, 'api'))
import darts_api as api  # noqa: E402

PORT_API, PORT_WEB = 8160, 8161
ORIGIN = f'http://127.0.0.1:{PORT_WEB}'
tmp = tempfile.mkdtemp()
app = api.App(os.path.join(tmp, 'd.db'), [ORIGIN], ORIGIN, cookie_secure=False)
srv = api.server(app, '127.0.0.1', PORT_API)
threading.Thread(target=srv.serve_forever, daemon=True).start()


def req(m, p, body=None, cookie=None):
    c = http.client.HTTPConnection('127.0.0.1', PORT_API, timeout=40)
    h = {'X-Real-IP': '10.1.1.1'}
    if body is not None or m != 'GET':
        h['Content-Type'] = 'application/json'; h['Origin'] = ORIGIN
    if cookie:
        h['Cookie'] = 'darts_sitzung=' + cookie
    c.request(m, p, body=json.dumps(body if body is not None else {}).encode() if m != 'GET' else None, headers=h)
    r = c.getresponse(); d = r.read(); sc = r.getheader('Set-Cookie'); c.close()
    return r.status, (json.loads(d) if d else None), sc


def konto(name, anzeige):
    link = app.konto_anlegen(name, 'admin' if name == 'timo' else 'spieler', anzeige)
    st, j, sc = req('POST', '/api/einladung', {'token': link.split('einladung=')[1], 'passwort': 'geheim123'})
    return sc.split(';')[0].split('=', 1)[1]


timo, lena = konto('timo', 'Timo'), konto('lenamuster', 'Lena')


class Web(http.server.SimpleHTTPRequestHandler):
    def __init__(s, *a, **k): super().__init__(*a, directory=REPO, **k)
    def log_message(s, *a): pass
    def proxy(s, m):
        n = int(s.headers.get('Content-Length') or 0); body = s.rfile.read(n) if n else None
        c = http.client.HTTPConnection('127.0.0.1', PORT_API, timeout=40)
        h = {k: v for k, v in s.headers.items() if k.lower() in ('cookie', 'content-type', 'origin', 'accept')}
        h['X-Real-IP'] = '10.2.2.2'
        c.request(m, s.path, body=body, headers=h); r = c.getresponse(); d = r.read()
        s.send_response(r.status)
        for k, v in r.getheaders():
            if k.lower() in ('content-type', 'set-cookie', 'cache-control'): s.send_header(k, v)
        s.send_header('Content-Length', str(len(d))); s.end_headers(); s.wfile.write(d); c.close()
    def do_GET(s):
        if s.path.startswith('/api/'): return s.proxy('GET')
        p = s.path.split('?')[0]
        m = re.match(r'^/(checkout|scoring|party)/(.+)$', p)
        if m: p = '/' + m.group(2)
        if p == '/': p = '/index.html'
        f = os.path.join(REPO, p.lstrip('/'))
        if not os.path.exists(f) and os.path.exists(f + '.html'): s.path = p + '.html' + (('?' + s.path.split('?', 1)[1]) if '?' in s.path else '')
        else: s.path = p + (('?' + s.path.split('?', 1)[1]) if '?' in s.path else '')
        return super().do_GET()
    def do_POST(s):
        if s.path.startswith('/api/'): return s.proxy('POST')
        s.send_error(405)


web = http.server.ThreadingHTTPServer(('127.0.0.1', PORT_WEB), Web)
threading.Thread(target=web.serve_forever, daemon=True).start()
# Match vorbereiten: Lena lädt Timo ein, Timo nimmt (per API) an
req('POST', '/api/freunde', {'name': 'timo'}, lena); req('POST', '/api/freunde', {'name': 'lenamuster'}, timo)   # Einladungen nur an Freunde
st, m, _ = req('POST', '/api/online/einladen', {'an': 'timo', 'einstellungen': {'start': 170, 'out': 'double', 'inn': 'straight', 'legs': 1, 'sets': 0}}, lena)
mid = m['id']
st, j, _ = req('POST', f'/api/online/{mid}/annehmen', {}, timo)
json.dump({'mid': mid, 'timo': timo, 'anwurf': j['anwurf']}, open(os.path.join(os.path.dirname(__file__), 'e2e_info.json'), 'w'))
print('bereit', mid, 'anwurf', j['anwurf'], flush=True)


# Lena spielt automatisch: wenn er dran ist, wirft er live 3 Darts (T20 T20 dann S10 -> Rest 0? nein: 170-60-60-10=40), sonst wartet er
def lena_spielt():
    seit = 0
    while True:
        st, j, _ = req('GET', f'/api/online/{mid}', cookie=lena)
        if j['status'] != 'laeuft':
            print('ende', j['status'], j['stand'], flush=True); return
        if j['stand']['dran'] == 0:
            nr = len(j['aufnahmen'])
            darts = [{'n': 20, 'm': 3, 'x': 0, 'y': -103}, {'n': 20, 'm': 3, 'x': 2, 'y': -102}, {'n': 10, 'm': 1, 'x': 140, 'y': 40}]
            if j['stand']['rest'][0] == 40:
                darts = [{'n': 20, 'm': 2, 'x': 0, 'y': -166}]
            for i, d in enumerate(darts):
                req('POST', f'/api/online/{mid}/dart', {'nr': nr, 'i': i, 'dart': d}, lena); time.sleep(0.6)
            st, j2, _ = req('POST', f'/api/online/{mid}/aufnahme', {'nr': nr, 'darts': darts}, lena)
            print('lena aufnahme', st, j2 and j2['stand']['rest'], flush=True)
        st, ev, _ = req('GET', f'/api/online/{mid}/ereignisse?seit={seit}&warte=5', cookie=lena)
        for e in (ev or {}).get('ereignisse', []):
            seit = max(seit, e['nr']); print('ev', e['art'], e['konto'], json.dumps(e['daten'])[:120], flush=True)


threading.Thread(target=lena_spielt, daemon=True).start()
try:
    while True: time.sleep(1)
except KeyboardInterrupt:
    pass
