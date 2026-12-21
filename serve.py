import argparse, http.server, mimetypes, os, ssl, socketserver, sys, logging
from urllib.parse import urlparse

crossOrigin = False
docRoots = ["build", "src", "lib", "doc", "."]  # (".": only licenses/, as on the site: see inRoot)

def inRoot(root, path):
    # @path (relative) as served from @root, or None if it may not be: outside the root,
    # or in "." but not licenses/ (keeping keys, .git, ... off the network)
    if root == "." and not path.startswith("licenses/"): return None
    rootPath, fullPath = os.path.abspath(root), os.path.abspath(os.path.join(root, path))
    return fullPath if fullPath.startswith(rootPath + os.sep) else None

def mimeType(extension):
    # The content type for a file with @extension: the table below's, or else Python's own guess.
    # Browsers won't draw an image sent as application/octet-stream, so that's only the last resort.
    return MIME_MAP.get(extension) or mimetypes.types_map.get(extension.lower(), "application/octet-stream")

MIME_MAP = {
   "": "text/html",
   ".html": "text/html",
   ".js": "application/javascript",
   ".mjs": "application/javascript",
   ".otf": "application/font-otf",
   ".pdf": "application/pdf",
   ".txt": "text/plain",
   ".png": "image/png",
   ".svg": "image/svg+xml",  # without it, an <img> of an SVG (the Guidebook's Podium icon) won't draw
   ".jpg": "image/jpeg",
   ".webm": "video/webm",
   ".webmanifest": "application/manifest+json",
}

logger = logging.getLogger(__name__)

class PodiumHandler(http.server.SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    timeout = 30  # close idle connections after 30s

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)

    def handle_one_request(self):
        """Handle a single HTTP request, catching malformed request errors."""
        try:
            super().handle_one_request()
        except Exception as e:
            # Silently ignore malformed requests from port scanners
            logger.debug(f"Malformed request ignored: {e}")

    def log_message(self, format, *args):
        # Override to use Python logging instead of stderr
        logger.info("%s - - [%s] %s" % (self.address_string(), self.log_date_time_string(), format % args))

    def _normalize_path(self, path):
        import re
        # Check if the exact file exists in any of the docRoots first
        for root in docRoots:
            if os.path.exists(os.path.join(root, path[1:])):
                return path

        # Fallback mappings if not found
        m = re.match(r'^/Guidebook\d+(?:\.\d+)*\.html$', path)
        if m:
            return "/Guidebook.html"

        m = re.match(r'^/release\d+(?:\.\d+)*\.html$', path)
        if m:
            return "/releaseNotes.html"

        m = re.match(r'^/assets-\d+(?:\.\d+)*(/.+)$', path)
        if m:
            return "/assets" + m.group(1)

        return path

    def do_HEAD(self):
        scheme, netloc, path, params, query, fragment = urlparse(self.path)
        path = self._normalize_path(path)[1:]

        for root in docRoots:
            fullPath = inRoot(root, path)
            if fullPath and os.path.exists(fullPath):
                self.send_response(200)
                filename, extension = os.path.splitext(path)
                mime_type = mimeType(extension)
                self.send_header("content-type", mime_type + "; charset=utf-8")
                self.send_header("Accept-Ranges", "bytes")
                self.send_header("Content-Length", os.path.getsize(fullPath))
                self.end_headers()
                return

        logger.debug(f"File not found: {self.path}")
        self.send_response(404)
        # HTTP/1.1 keep-alive: a bodyless response must declare zero length and
        # close, or the browser hangs waiting for a body that never comes
        # (manifests as "server stopped responding" / a hung page load).
        self.send_header("Content-Length", "0")
        self.send_header("Connection", "close")
        self.end_headers()

    def do_GET(self):
        scheme, netloc, path, params, query, fragment = urlparse(self.path)
        path = self._normalize_path(path)

        for root in docRoots:
            fullPath = inRoot(root, path[1:])
            if fullPath and os.path.exists(fullPath):
              logger.debug(f"GET: {fullPath}")
              self.send_response(200)
              filename, extension = os.path.splitext(path)
              mime_type = mimeType(extension)
              self.send_header("content-type", mime_type + "; charset=utf-8")
              self.send_header("connection", "close")
              self.send_header("content-length", os.path.getsize(fullPath))
              self.send_header("cache-control", "no-store")
              if crossOrigin:
                self.send_header("Cross-Origin-Opener-Policy", "same-origin")
                self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
              self.end_headers()
              with open(fullPath, 'rb') as f:
                self.wfile.write(f.read())
              return

        logger.debug(f"File not found: {self.path}")
        self.send_response(404)
        # HTTP/1.1 keep-alive: a bodyless response must declare zero length and
        # close, or the browser hangs waiting for a body that never comes
        # (manifests as "server stopped responding" / a hung page load).
        self.send_header("Content-Length", "0")
        self.send_header("Connection", "close")
        self.end_headers()


parser = argparse.ArgumentParser()
parser.add_argument('-p', '--port', nargs="?", const=True, default=9876, type=int, help='Listen port, defaults to 9876')
parser.add_argument('-c', '--cross_origin', nargs="?", default=False, help='Send same origin header, default=False')
parser.add_argument('-l', '--log-level', choices=['DEBUG', 'INFO', 'WARNING', 'ERROR'], default='INFO', help='Logging level (default: INFO)')
pargs = parser.parse_args()

# Configure logging
logging.basicConfig(
    level=getattr(logging, pargs.log_level),
    format='%(asctime)s - %(levelname)s - %(message)s',
    datefmt='%Y-%m-%d %H:%M:%S'
)

crossOrigin = pargs.cross_origin
address = ('0.0.0.0', pargs.port)

# Check for SSL certificates
if not os.path.exists("./cert.pem") or not os.path.exists("./key.pem"):
    logger.error("SSL certificates not found (cert.pem and/or key.pem)")
    logger.error("Generate certificates with: python3 build.py --cert")
    sys.exit(1)

sslContext = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
sslContext.minimum_version = ssl.TLSVersion.TLSv1_2
sslContext.maximum_version = ssl.TLSVersion.TLSv1_3
sslContext.load_cert_chain("./cert.pem", keyfile="key.pem")

# Wrap SSL per-connection in threads, not on the listening socket.
# This prevents a stalled SSL handshake from blocking the main accept loop.
class ThreadedSSLServer(http.server.ThreadingHTTPServer):
    def get_request(self):
        (sock, addr) = super().get_request()
        sock.settimeout(30)
        sslSock = sslContext.wrap_socket(sock, server_side=True)
        return (sslSock, addr)

handler_class = PodiumHandler

logger.info(f"Starting HTTPS server on https://0.0.0.0:{pargs.port}")
logger.info(f"Document roots: {', '.join(docRoots)}")
logger.info(f"Cross-origin headers: {crossOrigin}")
logger.info(f"Log level: {pargs.log_level}")

try:
    with ThreadedSSLServer(address, handler_class) as httpd:
        httpd.serve_forever()
except KeyboardInterrupt:
    logger.info("\nShutting down server...")
    sys.exit(0)
except Exception as ex:
    logger.exception(f"Server error: {ex}")
    sys.exit(1)
