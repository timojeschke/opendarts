# SPDX-License-Identifier: AGPL-3.0-or-later
"""Cookie for a browser that has signed in to an account before. Standard library only.

Strangers can fill the brake per account (ACCOUNT_FAIL_MAX in darts_api.py) and so lock the owner out. A browser that carries
this cookie for exactly this account skips that brake and has a small budget of its own instead. The value is
<random device id>.<expiry in ms>.<HMAC-SHA256>. The signature covers account, device id, expiry and the password hash: no
table is needed, the value shows no account name, and every new password ends all cookies of the account.
"""
import hashlib
import hmac
import re
import secrets

COOKIE = 'darts_bekannt'
COOKIE_PATH = '/api/'          # sign-in, password change, renaming and account deletion are the only places that read it
LIFETIME_S = 180 * 24 * 3600
ID_BYTES = 16                  # 22 characters URL-safe Base64
HEADER_MAX = 4096              # a longer Cookie header is not parsed for this cookie (parsing costs time on every sign-in)
VALUE_RE = re.compile(r'([A-Za-z0-9_-]{22})\.([0-9]{13})\.([0-9a-f]{64})\Z')


def signature(key, account, password_hash, device, expires):
    text = '\0'.join(('known-device', account, device, str(expires), password_hash))
    return hmac.new(key, text.encode(), hashlib.sha256).hexdigest()


def new_value(key, account, password_hash, now_ms):
    device, expires = secrets.token_urlsafe(ID_BYTES), now_ms + LIFETIME_S * 1000
    return f'{device}.{expires}.{signature(key, account, password_hash, device, expires)}'


def device_id(key, value, account, password_hash, now_ms):
    """Device id if the value was issued for this account and password and has not expired, otherwise None."""
    m = VALUE_RE.match(value or '')
    device, expires, mac = (m[1], int(m[2]), m[3]) if m else ('', 0, '')
    # Always exactly one signature computation, so the answer takes the same time for every value and account
    signed = hmac.compare_digest(mac, signature(key, account, password_hash or '', device, expires))
    return device if signed and password_hash is not None and expires > now_ms else None
