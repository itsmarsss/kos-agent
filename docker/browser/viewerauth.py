"""The cloud browser viewer's password check, for websockify's --auth-plugin.

HTTP basic auth, user `kos`, for noVNC's page and its socket both. The
password is read from the file named by --auth-source, so it is never in a
process's arguments or environment, and compared in constant time.
"""

import base64
import hmac

from websockify.auth_plugins import AuthenticationError

USER = "kos"
REALM = 'Basic realm="KOS cloud browser", charset="UTF-8"'


class ViewerAuth:
    def __init__(self, src=None):
        with open(src, encoding="utf-8") as f:
            # The whitespace around it stripped, as start.sh counts it.
            self.expected = f"{USER}:{f.read().strip()}".encode()

    def authenticate(self, headers, target_host, target_port):
        given = headers.get("Authorization") or ""
        if given.startswith("Basic "):
            try:
                sent = base64.b64decode(given[6:], validate=True)
            except ValueError:
                sent = b""
            if hmac.compare_digest(sent, self.expected):
                return
        raise AuthenticationError(response_code=401, response_headers={"WWW-Authenticate": REALM})
