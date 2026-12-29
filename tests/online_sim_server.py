#!/usr/bin/env python3
"""The real API on 127.0.0.1 with a throwaway database and a running match, for tests/x01-online-simulation.test.mjs.
Prints one JSON line (port, origin, match id, session cookie per account) and serves until its input ends, so it
ends with the test also when the test is stopped from outside."""
import json
import sqlite3
import sys
import tempfile

from e2e_online import ACCOUNTS, Env   # also puts api/ on the import path

import darts_api
import online


def main():
    # The test plays minutes within a second: the limits per minute of the server do not apply to it
    darts_api.ACCOUNT_REQUESTS_PER_MINUTE = online.WRITES_PER_MINUTE = 10 ** 6
    settings = {"start": 170, "out": "double", "inn": "straight", "legs": 3, "sets": 0}
    with tempfile.TemporaryDirectory() as tmp:
        env = Env(tmp)
        try:
            status, match, _ = env.call("POST", "/api/online/einladen", {"an": ACCOUNTS[1][0], "einstellungen": settings}, ACCOUNTS[0][0])
            if status != 201:
                raise SystemExit("invitation answered %s" % status)
            status, _, _ = env.call("POST", "/api/online/%s/annehmen" % match["id"], {}, ACCOUNTS[1][0])
            if status != 200:
                raise SystemExit("acceptance answered %s" % status)
            db = sqlite3.connect(env.app.db_path)   # who starts is drawn by lot; a repeatable run needs it fixed
            try:
                with db:
                    db.execute("UPDATE online_matches SET anwurf=0 WHERE id=?", (match["id"],))
            finally:
                db.close()
            print(json.dumps({"port": env.api_port, "origin": env.origin, "match": match["id"],
                              "accounts": [env.cookies[name] for name, _ in ACCOUNTS]}), flush=True)
            sys.stdin.read()
        finally:
            env.close()


if __name__ == "__main__":
    main()
