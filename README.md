# Podium

**Podium is:**

- An e-reader for music scores.
- 100% browser-based, 100% open source, 100% free.
- No installation, no registration, no login, no file import. Just use it!
- Works in Chrome, Edge, Firefox, and Safari on desktop, tablet, and smartphone.
- Unique UI featuring a circular menu and multiple layouts.
- Alternative to generic PDF viewers, customized for the layout and annotation of scores in PDF format.
- Not a music library: works with PDF files stored locally or in the cloud.
- Uses PDF annotations and embedded document metadata to store user edits.

## Compatibility

**Runs on:**

- Laptops, Chromebooks, tablets, smartphones: anything with a modern browser.

**Input devices:**

- S-Pen, Apple Pencil, USI styli, fingers and thumbs.
- Mouse, track pad, computer keyboard, Bluetooth page turners.

## Practice Tools

- Metronome with animated conducting baton.
- On-screen piano keyboard with assisted tuning and pitch detection.
- Audio/video recorder with instant replay.
- Stopwatch and clock.

## Browser Extension

A Chrome/Edge browser extension is available for opening PDF scores directly from web pages (including IMSLP) into Podium via context menu or toolbar popup.

## Links

- **App**: https://studiop5.org/podium
- **Guidebook**: https://studiop5.org/Guidebook.html
- **Release Notes**: https://studiop5.org/releaseNotes.html
- **Privacy**: https://studiop5.org/privacy.html
- **Terms**: https://studiop5.org/terms.html

## Development

### Prerequisites

The build tooling and dev server each come in two equivalent flavors — Node.js and Python.
Install what your chosen flavor needs:

- **Node.js** — runs `build.js` and `serve.js`; no npm packages needed. Its `--font` step
  still shells out to Python + fontTools.
- **Python 3.x with fonttools** (`pip install fonttools`) — runs `build.py` and `serve.py`,
  and serves the `--font` step of either build (on Windows the command is usually `python`,
  not `python3`).
- **ffmpeg** (optional) — piano sample processing (`--sample`) in either build.
- **ImageMagick** (optional) — PWA icon generation in either build.
- **openssl** — only for `python build.py --cert`; `node build.js --cert` is pure Node and
  needs no openssl.

### Development Server

Start the HTTPS development server with either flavor:

```bash
node serve.js          # or: python serve.py
```

The server starts on port 9876 with a self-signed certificate. Generate the certificate first
if needed:

```bash
node build.js --cert   # pure Node, no openssl needed
python build.py --cert # or this — it drives openssl
```

Navigate to `https://localhost:9876/pod.html` to use the application.

### Build System

The project ships two equivalent custom build systems — a Node.js port (`build.js`) and the
original Python build (`build.py`). They run the same steps and write the same outputs to
`build/`. The only difference is `--cert`: `node build.js --cert` is pure Node, while
`python build.py --cert` drives openssl. Both need Python + fontTools for the `--font` step.

#### Build Commands

| Node                     | Python                     | Description                                                                   |
| ------------------------ | -------------------------- | ----------------------------------------------------------------------------- |
| `node build.js`          | `python build.py`          | Full build (font, sample, yin, podium, guide)                                 |
| `node build.js --podium` | `python build.py --podium` | Build single-file app (`build/podium.html`)                                   |
| `node build.js --guide`  | `python build.py --guide`  | Build Guidebook keyword index                                                 |
| `node build.js --font`   | `python build.py --font`   | Build font assets (embeds Bravura.otf as base64; requires Python + fontTools) |
| `node build.js --sample` | `python build.py --sample` | Build piano samples (requires ffmpeg)                                         |
| `node build.js --yin`    | `python build.py --yin`    | Build pitch detection worklet (pure JavaScript)                               |
| `node build.js --cert`   | `python build.py --cert`   | Generate SSL certificate (Node is pure; Python drives openssl)                |
| `node build.js --clean`  | `python build.py --clean`  | Clean build artifacts                                                         |

The build creates a single-file distribution at `build/podium.html` that includes all
dependencies, assets, and source code inline.

## License

[GNU Affero General Public License v3](https://www.gnu.org/licenses/agpl-3.0-standalone.html)
