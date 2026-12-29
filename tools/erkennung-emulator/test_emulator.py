import base64
import importlib.util
import io
import json
import os
import socket
import struct
import threading
import time
import unittest
import urllib.error
import urllib.request

import emulator


def anfrage(port, methode, pfad, daten=None):
    kopf = {"Content-Type": "application/json"} if daten is not None else {}
    req = urllib.request.Request("http://127.0.0.1:%d%s" % (port, pfad), method=methode, headers=kopf,
                                 data=json.dumps(daten).encode() if daten is not None else None)
    try:
        with urllib.request.urlopen(req, timeout=5) as r:
            return r.status, dict(r.headers), r.read()
    except urllib.error.HTTPError as e:
        return e.code, dict(e.headers), e.read()


PIL = importlib.util.find_spec("PIL") is not None


class WsTestClient:
    def __init__(self, port):
        self.s = socket.create_connection(("127.0.0.1", port), timeout=5)
        schluessel = base64.b64encode(os.urandom(16)).decode()
        self.s.sendall(("GET /api/events HTTP/1.1\r\nHost: 127.0.0.1:%d\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                        "Sec-WebSocket-Key: %s\r\nSec-WebSocket-Version: 13\r\n\r\n" % (port, schluessel)).encode())
        self.kopf = b""
        while b"\r\n\r\n" not in self.kopf:
            self.kopf += self.s.recv(1)
        self.schluessel = schluessel

    def lesen(self, n):
        b = b""
        while len(b) < n:
            t = self.s.recv(n - len(b))
            if not t:
                raise ConnectionError
            b += t
        return b

    def frame(self):
        b0, b1 = self.lesen(2)
        n = b1 & 0x7F
        if n == 126:
            n = struct.unpack(">H", self.lesen(2))[0]
        return b0 & 0x0F, self.lesen(n)

    def senden(self, opcode, daten=b""):
        maske = os.urandom(4)
        self.s.sendall(bytes([0x80 | opcode, 0x80 | len(daten)]) + maske +
                       bytes(c ^ maske[i % 4] for i, c in enumerate(daten)))

    def zu(self):
        self.s.close()


class EmulatorTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = emulator.Emulator(("127.0.0.1", 0), takeout_ms=150)
        cls.port = cls.srv.server_address[1]
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()
        cls.srv.server_close()

    def setUp(self):
        anfrage(self.port, "POST", "/api/reset")
        anfrage(self.port, "PUT", "/api/start")

    def zustand(self):
        return json.loads(anfrage(self.port, "GET", "/api/state")[2])

    def test_wurf_segment_und_coords(self):
        for text, name, zahl, ring in [("T20", "T20", 20, 3), ("D16", "D16", 16, 2), ("S5", "S5", 5, 1),
                                       ("BULL", "D25", 25, 2), ("25", "S25", 25, 1), ("MISS", "M", 0, 0)]:
            anfrage(self.port, "POST", "/api/reset")
            code, _, body = anfrage(self.port, "POST", "/sim/wurf", {"segment": text})
            self.assertEqual(code, 200)
            z = self.zustand()
            self.assertEqual(z["numThrows"], 1)
            seg = z["throws"][0]["segment"]
            self.assertEqual((seg["name"], seg["number"], seg["multiplier"]), (name, zahl, ring))
            c = z["throws"][0]["coords"]
            # cross-check via the geometry: coordinates lie in the field of the segment
            self.assertEqual(emulator.feld_aus_mm(c["x"] * 170, c["y"] * 170)[:2], (zahl, ring))

    def test_wuerfe_zaehlen_und_koordinaten_vorgabe(self):
        anfrage(self.port, "POST", "/sim/wurf", {"segment": "S20"})
        anfrage(self.port, "POST", "/sim/wurf", {"x": 0.0, "y": 0.6})
        z = self.zustand()
        self.assertEqual(z["numThrows"], 2)
        self.assertEqual(z["throws"][1]["segment"]["name"], "T20")
        self.assertEqual(anfrage(self.port, "POST", "/sim/wurf", {"segment": "T21"})[0], 400)

    def test_ziehen_setzt_zurueck(self):
        anfrage(self.port, "POST", "/sim/wurf", {"segment": "T20"})
        self.assertEqual(anfrage(self.port, "POST", "/sim/ziehen")[0], 200)
        z = self.zustand()
        self.assertEqual((z["status"], z["numThrows"]), ("Takeout started", 1))
        self.assertEqual(anfrage(self.port, "POST", "/sim/wurf", {"segment": "S1"})[0], 409)
        for _ in range(50):
            time.sleep(0.05)
            z = self.zustand()
            if z["numThrows"] == 0:
                break
        self.assertEqual(z["numThrows"], 0)
        self.assertEqual(z["throws"], [])

    def test_hand_setzt_takeout_status_ohne_wuerfe_und_reset_beendet_ihn(self):
        # hand in the image, status Takeout, no throw
        self.assertEqual(anfrage(self.port, "POST", "/sim/hand", {"an": True})[0], 200)
        z = self.zustand()
        self.assertEqual((z["status"], z["numThrows"]), ("Takeout started", 0))
        anfrage(self.port, "POST", "/sim/hand", {"an": False})
        self.assertEqual(self.zustand()["status"], "Throw")

    def test_zufall(self):
        anfrage(self.port, "POST", "/sim/zufall", {"anzahl": 3})
        self.assertEqual(self.zustand()["numThrows"], 3)

    def test_steuerung(self):
        anfrage(self.port, "PUT", "/api/stop")
        self.assertFalse(self.zustand()["running"])
        anfrage(self.port, "PUT", "/api/start")
        self.assertTrue(self.zustand()["running"])
        self.assertEqual(anfrage(self.port, "POST", "/api/config/calibration/auto?distortion=true")[0], 200)

    def test_websocket(self):
        c = WsTestClient(self.port)
        try:
            self.assertIn(b"101", c.kopf.split(b"\r\n")[0])
            erwartet = base64.b64encode(__import__("hashlib").sha1((c.schluessel + emulator.WS_GUID).encode()).digest())
            self.assertIn(b"Sec-WebSocket-Accept: " + erwartet, c.kopf)
            anfrage(self.port, "POST", "/sim/wurf", {"segment": "T20"})
            opcode, daten = c.frame()
            self.assertEqual(opcode, 1)
            m = json.loads(daten)
            self.assertEqual(m["type"], "state")
            self.assertEqual(m["data"]["numThrows"], 1)
            self.assertEqual(m["data"]["throws"][0]["segment"]["name"], "T20")
            c.senden(0x9, b"hi")
            self.assertEqual(c.frame(), (0xA, b"hi"))
            c.senden(0x8, b"\x03\xe8")
            self.assertEqual(c.frame()[0], 0x8)
        finally:
            c.zu()

    def test_state_form(self):
        z = self.zustand()
        self.assertEqual(set(z), {"connected", "running", "status", "event", "numThrows", "throws"})
        self.assertEqual((z["connected"], z["running"], z["status"], z["event"], z["numThrows"], z["throws"]),
                         (True, True, "Throw", "Started", 0, []))

    @unittest.skipUnless(PIL, "Pillow (python3-pil) is missing")
    def test_bild_cams(self):
        from PIL import Image
        anfrage(self.port, "POST", "/sim/wurf", {"segment": "T20"})
        for n in range(3):
            code, kopf, body = anfrage(self.port, "GET", "/api/img/cams/%d" % n)
            self.assertEqual(code, 200)
            self.assertEqual(kopf["Content-Type"], "image/jpeg")
            self.assertEqual(kopf["Transfer-Encoding"], "chunked")
            self.assertNotIn("Content-Length", kopf)
            self.assertEqual(body[:2], b"\xff\xd8")
            self.assertEqual(Image.open(io.BytesIO(body)).size, (1280, 720))
        _, _, body = anfrage(self.port, "GET", "/api/img/cams/1?width=320&height=180")
        self.assertEqual(Image.open(io.BytesIO(body)).size, (320, 180))
        _, _, body = anfrage(self.port, "GET", "/api/img/cams/1?width=640")
        self.assertEqual(Image.open(io.BytesIO(body)).size, (640, 360))
        code, kopf, _ = anfrage(self.port, "GET", "/api/img/cams/3")
        self.assertEqual((code, kopf["Content-Type"].split(";")[0]), (400, "text/plain"))
        self.assertEqual(anfrage(self.port, "GET", "/api/img/cams/x")[0], 400)
        self.assertEqual(anfrage(self.port, "GET", "/api/cams/0/image")[0], 404)

    @unittest.skipUnless(PIL, "Pillow (python3-pil) is missing")
    def test_bild_je_wurf(self):
        anfrage(self.port, "POST", "/sim/wurf", {"segment": "T20"})
        anfrage(self.port, "POST", "/sim/wurf", {"segment": "S5"})
        anfrage(self.port, "POST", "/sim/wurf", {"segment": "D16"})
        hol = lambda q: anfrage(self.port, "GET", "/api/img/cams/0" + q)[2]
        j1, j2, j3 = hol("?throw=1"), hol("?throw=2"), hol("?throw=3")
        self.assertEqual(hol("?throw=0"), j1)  # 0 and 1 are equal
        self.assertEqual(hol("?throw=1"), j1)  # remembered, stable
        self.assertEqual(len({j1, j2, j3}), 3)
        self.assertEqual(hol("?throw=9"), j3)  # no image yet: the last remembered one
        self.assertEqual(hol(""), j3)  # current image shows all three throws
        anfrage(self.port, "POST", "/sim/ziehen")
        for _ in range(50):
            time.sleep(0.05)
            if self.zustand()["numThrows"] == 0:
                break
        self.assertEqual(self.zustand()["numThrows"], 0)
        leer = hol("")
        self.assertEqual(hol("?throw=2"), leer)  # remembered images are cleared
        self.assertNotEqual(leer, j3)

    @unittest.skipUnless(PIL, "Pillow (python3-pil) is missing")
    def test_bild_live(self):
        from PIL import Image
        gr = lambda q: Image.open(io.BytesIO(anfrage(self.port, "GET", "/api/img/live" + q)[2])).size
        self.assertEqual(gr("?cam=2&warp=false"), (1280, 720))
        self.assertEqual(gr("?cam=0&warp=true"), (1000, 1000))
        self.assertEqual(gr(""), (3840, 720))
        self.assertEqual(anfrage(self.port, "GET", "/api/img/live?cam=3")[0], 400)

    def test_stats(self):
        self.assertEqual(json.loads(anfrage(self.port, "GET", "/api/cams/stats")[2]),
                         {"resolution": {"width": 1280, "height": 720}, "fps": [15, 15, 15]})
        self.assertEqual(json.loads(anfrage(self.port, "GET", "/api/state/stats")[2]),
                         {"resolution": {"width": 320, "height": 180}, "fps": 15})
        self.assertEqual(json.loads(anfrage(self.port, "GET", "/api/cams/state")[2]),
                         {"isOpened": True, "isRunning": True})

    def _mjpeg_teile(self, pfad, anzahl):
        s = socket.create_connection(("127.0.0.1", self.port), timeout=10)
        try:
            s.sendall(("GET %s HTTP/1.1\r\nHost: x\r\n\r\n" % pfad).encode())
            puffer = b""
            while len(puffer) < 5000000 and puffer.count(b"X-Timestamp") < anzahl:
                stueck = s.recv(65536)
                if not stueck:   # the server closed the stream: without this the loop would never end
                    break
                puffer += stueck
        finally:
            s.close()  # disconnect: the stream must end cleanly
        kopf, _, rest = puffer.partition(b"\r\n\r\n")
        return kopf.decode(), rest

    @unittest.skipUnless(PIL, "Pillow (python3-pil) is missing")
    def test_mjpeg(self):
        import re
        for pfad in ("/api/streams/cams/1", "/api/streams/live"):
            kopf, rest = self._mjpeg_teile(pfad, 2)
            m = re.search(r"boundary=([0-9a-f]+)", kopf)
            self.assertIn("multipart/x-mixed-replace", kopf)
            self.assertTrue(m)
            self.assertGreaterEqual(rest.count(b"--" + m.group(1).encode()), 2)
            for h in (b"Content-Length: ", b"Content-Type: image/jpeg", b"X-Starttime: ", b"X-Timestamp: "):
                self.assertGreaterEqual(rest.count(h), 2, h)
        self.assertEqual(anfrage(self.port, "GET", "/api/streams/cams/3")[0], 400)

    def test_cors(self):
        _, kopf, _ = anfrage(self.port, "GET", "/api/state")
        self.assertEqual(kopf["Access-Control-Allow-Origin"], "*")
        code, kopf, _ = anfrage(self.port, "OPTIONS", "/api/img/cams/0")
        self.assertEqual(code, 204)
        self.assertEqual(kopf["Access-Control-Allow-Origin"], "*")
        self.assertIn("GET", kopf["Access-Control-Allow-Methods"])
        self.assertIn("PUT", kopf["Access-Control-Allow-Methods"])  # local addition
        self.assertNotIn("Access-Control-Allow-Private-Network", kopf)

    def test_steuerseite(self):
        code, _, body = anfrage(self.port, "GET", "/sim/")
        self.assertEqual(code, 200)
        self.assertIn(b"T20", body)


if __name__ == "__main__":
    unittest.main()
