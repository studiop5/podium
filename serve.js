#!/usr/bin/env node
// Serve Podium over HTTPS for development: the same static file server the old
// serve.py was, ported to Node so no Python is needed to run the app.
//
//   node serve.js            # https://localhost:9876
//   node serve.js -p 8000 -c -l DEBUG
//
// Certificates: cert.pem + key.pem in the working directory (node build.js
// --cert generates them). Document roots, in lookup order: build, src, lib,
// doc, and "." (the last one only serves licenses/, as on the site, so keys
// and .git stay off the network).
'use strict';
const fs = require('fs');
const https = require('https');
const path = require('path');

// ---------- command line ----------

const USAGE = `usage: node serve.js [options]

options:
  -p, --port <n>        listen port (default 9876)
  -c, --cross_origin    send Cross-Origin-Opener/Embedder-Policy headers
  -l, --log-level <lv>  DEBUG, INFO, WARNING or ERROR (default INFO)
  -h, --help            this help`;

function fail(message) {
  console.error(message);
  process.exit(1);
}

function parseArgs(argv) {
  const opts = { port: 9876, crossOrigin: false, logLevel: 'INFO' };
  for (let i = 0; i < argv.length; i++) {
    let name = argv[i];
    let value = null;
    const eq = name.indexOf('=');
    if (name.startsWith('--') && eq !== -1) { value = name.slice(eq + 1); name = name.slice(0, eq); }
    switch (name) {
      case '-p': case '--port':
        if (value === null) value = argv[++i];
        opts.port = Number(value);
        if (!Number.isInteger(opts.port) || opts.port < 0 || opts.port > 65535) {
          fail(`error: argument --port: invalid port number: ${value}\n\n${USAGE}`);
        }
        break;
      case '-c': case '--cross_origin': opts.crossOrigin = true; break;
      case '-l': case '--log-level':
        if (value === null) value = argv[++i];
        opts.logLevel = String(value).toUpperCase();
        break;
      case '-h': case '--help': console.log(USAGE); process.exit(0); break;
      default: fail(`error: unrecognized argument: ${name}\n\n${USAGE}`);
    }
  }
  if (!['DEBUG', 'INFO', 'WARNING', 'ERROR'].includes(opts.logLevel)) {
    fail(`error: argument --log-level: invalid choice: '${value}' (choose from DEBUG, INFO, WARNING, ERROR)\n\n${USAGE}`);
  }
  return opts;
}

const opts = parseArgs(process.argv.slice(2));

// ---------- logging (Python logging's "asctime - LEVEL - message", on stderr) ----------

const LOG_LEVELS = { DEBUG: 10, INFO: 20, WARNING: 30, ERROR: 40 };

function makeLogger(levelName) {
  const min = LOG_LEVELS[levelName];
  const log = (lvl, msg) => {
    if (LOG_LEVELS[lvl] < min) return;
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    const asTime = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} `
      + `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
    console.error(`${asTime} - ${lvl} - ${msg}`);
  };
  return {
    debug: (msg) => log('DEBUG', msg),
    info: (msg) => log('INFO', msg),
    warning: (msg) => log('WARNING', msg),
    error: (msg) => log('ERROR', msg),
  };
}

const logger = makeLogger(opts.logLevel);

// ---------- static file serving ----------

const docRoots = ['build', 'src', 'lib', 'doc', '.']; // (".": only licenses/, as on the site: see inRoot)

// @relPath (no leading "/") as served from @root, or null if it may not be:
// outside the root, or in "." but not licenses/ (keeping keys, .git, ... off
// the network).
function inRoot(root, relPath) {
  if (root === '.' && !relPath.startsWith('licenses/')) return null;
  const rootPath = path.resolve(root);
  const fullPath = path.resolve(root, relPath);
  return fullPath.startsWith(rootPath + path.sep) ? fullPath : null;
}

const MIME_MAP = {
  '': 'text/html',
  '.html': 'text/html',
  '.js': 'application/javascript',
  '.mjs': 'application/javascript',
  '.otf': 'application/font-otf',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.webm': 'video/webm',
  '.webmanifest': 'application/manifest+json',
};

function isFile(p) {
  try { return fs.statSync(p).isFile(); } catch { return false; }
}

function normalizePath(reqPath) {
  // Check if the exact file exists in any of the docRoots first
  for (const root of docRoots) {
    if (isFile(path.join(root, reqPath.slice(1)))) return reqPath;
  }
  // Fallback mappings (versioned names on the site map to the unversioned file)
  let m = /^\/Guidebook\d+(?:\.\d+)*\.html$/.exec(reqPath);
  if (m) return '/Guidebook.html';
  m = /^\/release\d+(?:\.\d+)*\.html$/.exec(reqPath);
  if (m) return '/releaseNotes.html';
  m = /^\/assets-\d+(?:\.\d+)*(\/.+)$/.exec(reqPath);
  if (m) return '/assets' + m[1];
  // The manifest and apple-touch-icon links point at root icon192.png /
  // icon512.png; the build generates them under build/icons/.
  m = /^\/icon(192|512)\.png$/.exec(reqPath);
  if (m) return '/icons/icon' + m[1] + '.png';
  return reqPath;
}

function handler(req, res) {
  const reqPath = normalizePath(req.url.split('?')[0]);
  for (const root of docRoots) {
    const fullPath = inRoot(root, reqPath.slice(1));
    if (!fullPath) continue;
    let stat;
    try { stat = fs.statSync(fullPath); } catch { continue; }
    if (!stat.isFile()) continue;
    const extension = path.extname(reqPath);
    const mime = Object.hasOwn(MIME_MAP, extension) ? MIME_MAP[extension] : 'application/octet-stream';
    if (req.method === 'HEAD') {
      res.writeHead(200, {
        'content-type': `${mime}; charset=utf-8`,
        'Accept-Ranges': 'bytes',
        'Content-Length': stat.size,
      });
      res.end();
    } else {
      logger.debug(`GET: ${fullPath}`);
      const headers = {
        'content-type': `${mime}; charset=utf-8`,
        'connection': 'close',
        'content-length': stat.size,
        'cache-control': 'no-store',
      };
      if (opts.crossOrigin) {
        headers['Cross-Origin-Opener-Policy'] = 'same-origin';
        headers['Cross-Origin-Embedder-Policy'] = 'require-corp';
      }
      res.writeHead(200, headers);
      res.end(fs.readFileSync(fullPath));
    }
    logger.info(`${req.method} ${req.url} -> 200`);
    return;
  }
  logger.debug(`File not found: ${req.url}`);
  // HTTP/1.1 keep-alive: a bodyless response must declare zero length and
  // close, or the browser hangs waiting for a body that never comes
  // (manifests as "server stopped responding" / a hung page load).
  res.writeHead(404, { 'Content-Length': '0', 'Connection': 'close' });
  res.end();
  logger.info(`${req.method} ${req.url} -> 404`);
}

// ---------- start ----------

if (!fs.existsSync('cert.pem') || !fs.existsSync('key.pem')) {
  logger.error('SSL certificates not found (cert.pem and/or key.pem)');
  logger.error('Generate certificates with: node build.js --cert');
  process.exit(1);
}

const server = https.createServer({
  cert: fs.readFileSync('cert.pem'),
  key: fs.readFileSync('key.pem'),
  minVersion: 'TLSv1.2',
  maxVersion: 'TLSv1.3',
}, handler);

// Close idle connections after 30s (as serve.py's handler timeout did), and
// don't let a malformed request take the server down.
server.timeout = 30000;
server.on('clientError', (err, socket) => {
  logger.debug(`Malformed request ignored: ${err.message}`);
  socket.destroy();
});
server.on('error', (err) => {
  logger.error(`Server error: ${err.message}`);
  process.exit(1);
});

logger.info(`Starting HTTPS server on https://0.0.0.0:${opts.port}`);
logger.info(`Document roots: ${docRoots.join(', ')}`);
logger.info(`Cross-origin headers: ${opts.crossOrigin}`);
logger.info(`Log level: ${opts.logLevel}`);
server.listen(opts.port, '0.0.0.0');

process.on('SIGINT', () => {
  logger.info('\nShutting down server...');
  server.close(() => process.exit(0));
});