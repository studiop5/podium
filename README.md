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

- Node.js (build tooling and dev server; no npm packages needed)
- Python 3.x with fonttools (`pip install fonttools`) — only for the font build step (on Windows the command is usually `python`, not `python3`)
- ffmpeg (optional, for piano sample processing)
- ImageMagick (optional, for PWA icon generation)

### Development Server

Start the HTTPS development server:

```bash
node serve.js
```

The server starts on port 9876 with a self-signed certificate. Generate the certificate first if needed:

```bash
node build.js --cert
```

Navigate to `https://localhost:9876/pod.html` to use the application.

### Build System

This project uses a custom Node.js-based build system. Python is only needed for the font step (fontTools).

#### Build Commands

| Command                  | Description                                                                   |
| ------------------------ | ----------------------------------------------------------------------------- |
| `node build.js`          | Full build (font, sample, yin, podium, guide)                                 |
| `node build.js --podium` | Build single-file app (`build/podium.html`)                                   |
| `node build.js --guide`  | Build Guidebook keyword index                                                 |
| `node build.js --font`   | Build font assets (embeds Bravura.otf as base64; requires Python + fontTools) |
| `node build.js --sample` | Build piano samples (requires ffmpeg)                                         |
| `node build.js --yin`    | Build pitch detection worklet (pure JavaScript)                               |
| `node build.js --cert`   | Generate SSL certificate (pure Node.js, no openssl needed)                    |
| `node build.js --clean`  | Clean build artifacts                                                         |

The build system creates a single-file distribution at `build/podium.html` that includes all dependencies, assets, and source code inline.

## License

[GNU Affero General Public License v3](https://www.gnu.org/licenses/agpl-3.0-standalone.html)
