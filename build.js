#!/usr/bin/env node
// Build Podium's derived artifacts into build/ (fonts, samples, the YIN worklet,
// the 1-file page, the dev certificate, the Guidebook index).
//
// This is the Node port of the old build.py: same steps, same outputs, same
// command line. The only external tools left are the ones that genuinely need
// them: python + fontTools for the font (build_font.py) and ffmpeg for the
// samples. The YIN pitch detector is pure JavaScript now (no emcc), and the
// dev certificate is generated in pure JavaScript too (certgen.js, no openssl).
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { spawnSync } = require('child_process');
const certgen = require('./certgen.js');

function fail(message) {
  console.error(message);
  process.exit(1);
}

// ---------- command line ----------

const USAGE = `usage: node build.js [options]

With no arguments, rebuilds everything (font, samples, podium, yin, guide).

options:
  -s, --sample        (re)build build/sample.js (needs ffmpeg in your path)
  -f, --font          (re)build build/font.js (needs python + fontTools)
  -p, --podium        (re)build build/podium.html
  -y, --yin           (re)build build/yin-worklet.js
  -g, --guide         (re)build the Guidebook keyword index
      --certificate,
      --cert          (re)build the dev certificate (cert.pem, key.pem)
      --cert-host     comma-separated extra SAN hosts (IPs and/or names)
  -c, --clean         remove build/ and exit
  -v, --verbose       progress output`;

function parseArgs(argv) {
  if (argv.length === 0) {
    // No arguments: rebuild everything.
    return {
      verbose: true, font: true, sample: true, podium: true, yin: true,
      guide: true, cert: false, clean: false, cert_host: ''
    };
  }
  const args = {
    verbose: false, font: false, sample: false, podium: false,
    yin: false, guide: false, cert: false, clean: false, cert_host: ''
  };
  for (let i = 0; i < argv.length; i++) {
    let name = argv[i];
    let value = null;
    const eq = name.indexOf('=');
    if (name.startsWith('--') && eq !== -1) { value = name.slice(eq + 1); name = name.slice(0, eq); }
    switch (name) {
      case '-s': case '--sample': args.sample = true; break;
      case '-f': case '--font': args.font = true; break;
      case '-p': case '--podium': args.podium = true; break;
      case '-y': case '--yin': args.yin = true; break;
      case '-g': case '--guide': args.guide = true; break;
      case '--certificate': case '--cert': args.cert = true; break;
      case '--cert-host':
        if (value === null) {
          value = argv[++i];
          if (value === undefined) fail(`error: argument --cert-host: expected one argument\n\n${USAGE}`);
        }
        args.cert_host = value;
        break;
      case '-c': case '--clean': args.clean = true; break;
      case '-v': case '--verbose': args.verbose = true; break;
      case '-h': case '--help': console.log(USAGE); process.exit(0); break;
      default: fail(`error: unrecognized argument: ${name}\n\n${USAGE}`);
    }
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));

// ---------- helpers ----------

// shutil.which, enough for our needs: first matching name on the PATH.
function which(cmd) {
  const isWin = process.platform === 'win32';
  const exts = (isWin && !cmd.includes('.'))
    ? (process.env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean)
    : [''];
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const candidate = path.join(dir, cmd + ext);
      try {
        if (!fs.statSync(candidate).isFile()) continue;
        if (!isWin) fs.accessSync(candidate, fs.constants.X_OK);
        return candidate;
      } catch { /* try the next candidate */ }
    }
  }
  return null;
}

// Read a text file the way Python's open(..., encoding='utf-8') does: universal
// newlines, so a CRLF checkout (git core.autocrlf on Windows) reads as LF.
function readTextNormalized(fileName) {
  return fs.readFileSync(fileName, 'utf8').replace(/\r\n/g, '\n');
}

// Read a file the way Python iterates one opened with newline='': lines keep
// their endings ("\r\n" survives on a CRLF checkout), and a trailing newline
// does not produce a final empty line.
function readRawLines(fileName) {
  const lines = fs.readFileSync(fileName, 'utf8').split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

// An output sink standing in for Python's file object / StringIO.
function makeSink() {
  const parts = [];
  return { write(s) { parts.push(s); }, get text() { return parts.join(''); } };
}

// ---------- clean ----------

if (args.clean) {
  if (args.verbose) console.log('Cleaning build artifacts...');
  if (fs.existsSync('build')) {
    fs.rmSync('build', { recursive: true, force: true });
    if (args.verbose) console.log('Removed build/');
  }
  if (args.verbose) console.log('Clean complete.');
  process.exit(0);
}

fs.mkdirSync('build', { recursive: true });

// ---------- the Packager ----------

// Copies a javascript file to the output, minus comments, expanding the
// "// #include" directives. State (skip regions, comments, open strings) is per
// instance, like the Python class: a "minified" include is packaged by a fresh
// Packager writing into the same output.
class Packager {
  constructor(inFileName, lines, outFileObj) {
    this.inSkip = false;
    this.inComment = false;
    this.inString = false;
    this.inTemplateLiteral = false;
    if (args.verbose) console.log('packaging', inFileName);
    let lineNumber = 0;
    for (const rawLine of lines) {
      lineNumber += 1;
      // A checkout converted to CRLF by git (core.autocrlf on Windows) would
      // otherwise paste "\r\n" line endings into the bundle: drop them.
      const line = rawLine.replace(/[\r\n]+$/, '');
      // skip directives
      if (line.includes('// +skip')) this.inSkip = true;
      else if (line.includes('// -skip')) this.inSkip = false;
      if (this.inSkip) continue;
      // "<!--[" / "]-->" lines surrounding square brackets are stripped, so html
      // can be commented out for "unprocessed" files while uncommented in the
      // "processed" one.
      if (line.includes('<!--[')) continue;
      if (line.includes(']-->')) continue;
      // "// #write <text>" writes <text> to the output as is.
      if (line.includes('// #write ')) {
        outFileObj.write(line.replaceAll('// #write ', ''));
        continue;
      }
      // "// #include <path> [verb ...]" includes another file.
      if (line.includes('// #include ')) {
        this.processInclude(line, outFileObj);
        continue;
      }
      // The source code uses only double-quoted strings; template literals can
      // span lines and contain double quotes, so they are tracked separately.
      if (this.inString && !this.inTemplateLiteral) {
        console.log(`Error at ${inFileName}:${lineNumber}, unterminated string |${line}|`);
      }
      const charCount = line.length;
      let i = 0;
      let outLine = '';
      while (i < charCount) {
        const char = line[i];
        // Not in a comment - check for strings and template literals
        if (!this.inComment) {
          // Entering/exiting a template literal
          if (char === '`' && (i === 0 || line[i - 1] !== '\\')) {
            this.inTemplateLiteral = !this.inTemplateLiteral;
            outLine += char;
            i += 1;
            continue;
          }
          // Inside a template literal: copy characters (don't track double quotes)
          if (this.inTemplateLiteral) {
            outLine += char;
            i += 1;
            continue;
          }
          // Entering/exiting a double-quoted string
          if (char === '"' && (i === 0 || line[i - 1] !== '\\')) {
            this.inString = !this.inString;
            outLine += char;
            i += 1;
            continue;
          }
          // Inside a string: copy the character
          if (this.inString) {
            outLine += char;
            i += 1;
            continue;
          }
        }
        // Check for comments
        if (i < charCount - 1) {
          const nextChar = line[i + 1];
          if (char === '/') {
            if (nextChar === '/') {
              // Comment to the end of the line: emit what was collected.
              outLine = outLine.trim();
              if (outLine.length > 0) {
                outFileObj.write(outLine);
                outFileObj.write('\n');
              }
              outLine = '';
              break;
            }
            if (nextChar === '*') {
              this.inComment = true;
              i += 2;
              continue;
            }
          }
          if (this.inComment && char === '*' && nextChar === '/') {
            this.inComment = false;
            i += 2;
            continue;
          }
        }
        if (!this.inComment) outLine += char;
        i += 1;
      }
      outLine = outLine.trim();
      if (outLine.length > 0) {
        outFileObj.write(outLine);
        outFileObj.write('\n');
      }
    }
  }

  processInclude(line, outFileObj) {
    const parts = line.trim().split(/\s+/);
    const includedFilePath = parts[2];
    if (args.verbose) console.log('including ', includedFilePath);
    // Echo the directive as an inclusion marker (check_script uses these to
    // locate errors), normalized to LF.
    outFileObj.write(line.replace('#include', '#inclusion') + '\n');
    if (line.includes('minified')) {
      new Packager(includedFilePath, readRawLines(includedFilePath), outFileObj);
    } else if (line.includes('deflateAs')) {
      this.deflateAs(parts[parts.length - 1], includedFilePath, outFileObj);
    } else if (line.includes('b64gzip')) {
      // Never implemented (not even in build.py): fail loudly rather than emit
      // a half-expanded directive.
      fail(`Error: the "b64gzip" include verb is not implemented (from: ${line.trim()})`);
    } else if (line.includes('urlBlob')) {
      const urlName = parts[parts.length - 1];
      outFileObj.write(`\n\nfunction ${urlName}_func() {\n`);
      outFileObj.write(readTextNormalized(includedFilePath));
      outFileObj.write('}\n');
      outFileObj.write(`let ${urlName} = window.URL.createObjectURL(new Blob(["(" + ${urlName}_func.toString() + ")"], {type: "text/javascript"}));\n`);
    } else if (parts.slice(3).includes('as')) {
      // Embed the file's text as a javascript template literal assigned to a name.
      const varName = parts[parts.length - 1];
      const content = readTextNormalized(includedFilePath);
      const escaped = content.split('\\').join('\\\\').split('`').join('\\`').split('$').join('\\$');
      outFileObj.write(`${varName} = \`${escaped}\`;\n`);
    } else {
      // Plain copy as text, normalized to LF.
      outFileObj.write(readTextNormalized(includedFilePath));
    }
  }

  // gzip the included file and embed it as the base64 of a string variable:
  //   let <name> = "<gzip|base64>" ;
  deflateAs(stringName, includedFilePath, outFileObj) {
    outFileObj.write(`let ${stringName} = "`);
    const fileContents = fs.readFileSync(includedFilePath);
    // Level 9, like Python's gzip.compress default. mtime 0 makes the output
    // reproducible; Python's gzip stamped the current time, so its embedded
    // blob differed run to run (the inflated payload is the same either way).
    const compressed = zlib.gzipSync(fileContents, { level: 9, mtime: 0 });
    outFileObj.write(compressed.toString('base64'));
    outFileObj.write('" ;\n');
  }
}

// Build one file through the Packager (output written with LF endings).
function build(inFileName, outFileName) {
  const out = makeSink();
  new Packager(inFileName, readRawLines(inFileName), out);
  fs.writeFileSync(outFileName, out.text, 'utf8');
}

// ---------- font ----------

// Find a Python 3 interpreter: build_font.py (fontTools) stays Python by design.
function findPython() {
  const candidates = process.platform === 'win32'
    ? ['python', 'python3', 'py']
    : ['python3', 'python', 'py'];
  for (const cmd of candidates) {
    const probe = spawnSync(cmd, ['--version'], { stdio: 'ignore' });
    if (!probe.error && probe.status === 0) return cmd;
  }
  return null;
}

function buildFont() {
  const python = findPython();
  if (!python) {
    fail('Fatal error: building the font requires a Python 3 executable in your path.\n'
      + 'build_font.py needs fontTools:  pip install fonttools');
  }
  // build_font.py subsets lib/BravuraText.otf and composes the extra glyphs,
  // writing build/Brava.otf (and printing what it did).
  const result = spawnSync(python, ['build_font.py'], { stdio: 'inherit' });
  if (result.error) fail(`Fatal error: could not run ${python} build_font.py: ${result.error.message}`);
  if (result.status !== 0) process.exit(result.status ?? 1);

  const outFileName = 'build/font.js';
  const chunks = [];
  chunks.push('\n  { window.fontData = {} ;\n\n'
    + '    // Brava, our Bravura Text (see build_font.py): CSS family "Brava", PDF font "Music Symbols"\n'
    + '    const bravaBase64 = "');
  chunks.push(fs.readFileSync('build/Brava.otf').toString('base64'));
  chunks.push('";\n\n'
    + '    let fontFile = new FontFace("Brava", "url(data:font/otf;charset=utf-8;base64," + bravaBase64 + ")");\n'
    + '    document.fonts.add(fontFile);\n'
    + '    await fontFile.load();\n\n'
    + '    // Lazy loading: convert base64 to Uint8Array only when PDF-lib needs it\n'
    + '    window.fontData["Music Symbols"] = function() {\n'
    + '      if (!this._bytes) {\n'
    + '        const binary = atob(bravaBase64);\n'
    + '        this._bytes = new Uint8Array(binary.length);\n'
    + '        for (let i = 0; i < binary.length; i++) {\n'
    + '          this._bytes[i] = binary.charCodeAt(i);\n'
    + '        }\n'
    + '      }\n'
    + '      return this._bytes;\n'
    + '    }.bind({});\n\n'
    + '    // Inter: the interface font (not offered by the Text tool, so no PDF-lib data). One\n'
    + '    // variable file holds every weight. lib/Inter-LGC.woff2 is Inter 4.001 (google/fonts:\n'
    + '    // ofl/inter) with its optical size fixed at 14, cut down to Latin, Greek and Cyrillic:\n'
    + '    //   python3 -m fontTools.varLib.instancer "Inter[opsz,wght].ttf" opsz=14 -o Inter-wght.ttf\n'
    + '    //   python3 -m fontTools.subset Inter-wght.ttf --flavor=woff2 --output-file=Inter-LGC.woff2\n'
    + '    //     --unicodes=U+0000-024F,U+0300-036F,U+0370-03FF,U+0400-04FF,U+1E00-1EFF,U+2000-206F,U+20A0-20CF,U+2100-214F,U+2190-21FF,U+2212\n'
    + '    const interBase64 = "');
  chunks.push(fs.readFileSync('lib/Inter-LGC.woff2').toString('base64'));
  chunks.push('";\n\n'
    + '    let interFont = new FontFace("Inter", "url(data:font/woff2;base64," + interBase64 + ")", { weight: "100 900" });\n'
    + '    document.fonts.add(interFont);\n'
    + '    await interFont.load();\n\n'
    + '    // Patrick Hand font\n'
    + '    const patrickHandBase64 = "');
  chunks.push(fs.readFileSync('lib/PatrickHand-Regular.ttf').toString('base64'));
  chunks.push('";\n\n'
    + '    let patrickHandFont = new FontFace("Patrick Hand", "url(data:font/ttf;charset=utf-8;base64," + patrickHandBase64 + ")");\n'
    + '    document.fonts.add(patrickHandFont);\n'
    + '    await patrickHandFont.load();\n\n'
    + '    // Store Patrick Hand data for PDF-lib\n'
    + '    window.fontData["Patrick Hand"] = function() {\n'
    + '      if (!this._bytes) {\n'
    + '        const binary = atob(patrickHandBase64);\n'
    + '        this._bytes = new Uint8Array(binary.length);\n'
    + '        for (let i = 0; i < binary.length; i++) {\n'
    + '          this._bytes[i] = binary.charCodeAt(i);\n'
    + '        }\n'
    + '      }\n'
    + '      return this._bytes;\n'
    + '    }.bind({});\n'
    + '  }\n  ');
  fs.writeFileSync(outFileName, chunks.join(''), 'utf8');

  if (args.verbose) console.log(`-- ${outFileName} (re)built`);
}

// ---------- sample ----------

function buildSample() {
  const ffmpeg = which('ffmpeg');
  if (!ffmpeg) {
    fail('Fatal error: building samples requires ffmpeg executable in your path.');
  }

  // The samples we package as ASPN:midi number items. The standard 88-key piano
  // range is A0-C8, but we currently only use the typical harpsichord/fortepiano
  // range of f1-f6. The Salamander samples include A,C,Ds, and Fs within each
  // octave: intervening pitches must be generated programmatically.
  const notes = {
    'F#1': '30', 'A1': '33', 'C2': '36', 'D#2': '39', 'F#2': '42',
    'A2': '45', 'C3': '48', 'D#3': '51', 'F#3': '54', 'A3': '57',
    'C4': '60', 'D#4': '63', 'F#4': '66', 'A4': '69', 'C5': '72',
    'D#5': '75', 'F#5': '78', 'A5': '81', 'C6': '84', 'D#6': '87',
  };
  const root = 'lib/Salamander';

  // Convert .wav sample files to mp3. Duration will be 2.25s.
  for (const [note, midi] of Object.entries(notes)) {
    const ifname = `${root}/${note}v8.wav`;
    const ofname = `${midi}.mp3`;
    if (args.verbose) console.log(`Converting ${ifname} to ${ofname}`);
    const result = spawnSync(ffmpeg, ['-y', '-loglevel', 'error', '-i', ifname,
      '-acodec', 'libmp3lame', '-t', '2.25s', '-ac', '2',
      '-b:a', '128k', '-ar', '22050', ofname], { stdio: 'ignore' });
    if (result.status !== 0) {
      fail(`Fatal error: ffmpeg failed converting ${ifname} (exit ${result.status})`);
    }
  }

  // Package the mp3 files in a javascript module.
  const outFileName = 'build/sample.js';
  const chunks = [];
  chunks.push('/** Salamandar piano samples as base64 MP3 **/\n\n// +skip\nexport {pianoSamples}\n// -skip\n');
  chunks.push('let pianoSamples={\n');
  const mp3Files = fs.readdirSync('.').filter((f) => f.endsWith('.mp3')).sort();
  for (const fileName of mp3Files) {
    const varName = fileName.split('.')[0];
    if (args.verbose) console.log(`Converting ${fileName} to base64 and adding to ${outFileName}`);
    chunks.push(varName);
    chunks.push(':atob("');
    chunks.push(fs.readFileSync(fileName).toString('base64'));
    chunks.push('"),\n');
  }
  chunks.push('}\n');
  fs.writeFileSync(outFileName, chunks.join(''), 'utf8');

  // Clean up the mp3 files.
  for (const midi of Object.values(notes)) {
    try { fs.rmSync(`${midi}.mp3`); } catch { /* already gone */ }
  }
}

// ---------- yin ----------

// The YIN pitch detector is pure javascript now (src/yin-worklet.js): there is
// no C source and no emcc step, just packaging.
function buildYin() {
  console.log('Building YIN worklet...');
  const workletOutputPath = path.join('build', 'yin-worklet.js');
  if (args.verbose) console.log(`  Packaging src/yin-worklet.js -> ${workletOutputPath}...`);
  build(path.join('src', 'yin-worklet.js'), workletOutputPath);
  // Remove the WASM artifacts of the old C/emcc build, so a stale yin.wasm
  // cannot linger next to the pure-JS worklet.
  for (const stale of [path.join('build', 'yin.wasm'), path.join('build', 'yin-wasm.b64')]) {
    if (fs.existsSync(stale)) {
      fs.rmSync(stale);
      if (args.verbose) console.log(`  Removed stale ${stale}`);
    }
  }
  if (args.verbose) console.log(`-- ${workletOutputPath} (re)built`);
}

// ---------- podium page ----------

// The page of the 1-file build is derived from the development page,
// src/pod.html, so that the two cannot drift apart. Only what must differ is
// patched in: the license in full, the PWA links, the service worker, and the
// scripts, which are all included inline. Every patch must match exactly once:
// a change to pod.html that breaks one stops the build.
const PODIUM_PAGE_INCLUDE = '      // #include src/main.js minified\n';
const PODIUM_PAGE_PATCHES = [
  // the license, in full, follows the page's own license notice:
  ['<https:/\\/www.gnu.org/licenses/>.\n-->\n',
    '<https:/\\/www.gnu.org/licenses/>.\n-->\n\n<!--\n{LICENSE}-->\n'],
  ['    <title id="title">Podium</title>\n',
    '    <link rel="canonical" href="https://studiop5.org/podium">\n'
    + '    <link rel="manifest" href="manifest.webmanifest" />\n'
    + '    <link rel="apple-touch-icon" href="icon192.png">\n'
    + '    <meta name="apple-mobile-web-app-capable" content="yes">\n'
    + '    <meta name="apple-mobile-web-app-title" content="Podium">\n'
    + '    <title id="title">Podium</title>\n'],
  // the libraries are included by main.js itself (see its #include's):
  ['    <script src="fabric.min.js"></script> \n', ''],
  ['    <script type="module">import * as pdfjsLib from \'./pdf.min.mjs\'; window.pdfjsLib = pdfjsLib;</script>\n', ''],
  ['    <script src="pdf-lib.min.js"></script> \n', ''],
  ['    <script src="fontkit.umd.min.js"></script> \n', ''],
  ['    <script src="main.js" type="module"></script> \n',
    '    <script>\n'
    + '      // Register service worker for PWA functionality\n'
    + '      if (\'serviceWorker\' in navigator) {\n'
    + '        window.addEventListener(\'load\', () => {\n'
    + '          navigator.serviceWorker.register(\'sw.js\')\n'
    + '            .then(registration => {\n'
    + '              console.log(\'Podium: Service Worker registered with scope:\', registration.scope);\n'
    + '            })\n'
    + '            .catch(error => {\n'
    + '              console.log(\'Podium: Service Worker registration failed:\', error);\n'
    + '            });\n'
    + '        });\n'
    + '      }\n'
    + '    </script>\n'
    + '    <script type="module">\n'
    + PODIUM_PAGE_INCLUDE
    + '    </script>\n'],
];

function buildPodiumPage(outFileName) {
  // Read the page with its own line endings normalized to LF, so the patch
  // targets below match even in a checkout that git has converted to CRLF
  // (core.autocrlf on Windows). The written file is LF as well.
  let page = readTextNormalized('src/pod.html');
  const license = readTextNormalized('LICENSE');
  for (const [oldS, newS] of PODIUM_PAGE_PATCHES) {
    const count = page.split(oldS).length - 1;
    if (count !== 1) {
      fail(`Error: page patch target not found exactly once in src/pod.html: ${JSON.stringify(oldS)}`);
    }
    // Function replacements: the license (or a patch) may contain "$", which
    // String.replace would otherwise interpret as a replacement pattern.
    page = page.replace(oldS, () => newS.replace('{LICENSE}', () => license));
  }
  // Only main.js goes through the Packager. The page itself is written as is:
  // the Packager reads its input as javascript, and would strip, say, the
  // rest of any line of html text containing "//".
  const parts = page.split(PODIUM_PAGE_INCLUDE);
  if (parts.length !== 2) {
    fail(`Error: src/pod.html must contain the include directive exactly once (found ${parts.length - 1}).`);
  }
  const [head, tail] = parts;
  const script = makeSink();
  new Packager('src/pod.html', [PODIUM_PAGE_INCLUDE], script);
  const scriptText = script.text;
  fs.writeFileSync(outFileName, head + scriptText + tail, 'utf8');
  checkScript(scriptText);
}

// Check that the 1-file build's script parses, and stop the build if it doesn't.
// The point is the one error that can't happen while developing: in development
// each file in src/ is a module with its own top-level scope, but the build
// pastes them all into one module script (see Packager), so a top-level name
// (let, const, class or function) declared in two files is declared twice. A
// browser then refuses to run the script at all, and PODIUM doesn't load. The
// check is node's own parser (node --check), so it finds exactly what a browser
// would. It reports where the error is: the Packager marks the start of each
// file it pastes in with a "// #inclusion <path>" line, so the last marker of a
// file in src/ before the error's line names its file. (Only src/ files count:
// yin.js pastes build/ files into itself, as strings.)
function checkScript(script) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'podium-check-'));
  const tmpPath = path.join(tmpDir, 'podium.mjs'); // .mjs: node parses it as a module, as the page does
  fs.writeFileSync(tmpPath, script, 'utf8');
  const result = spawnSync(process.execPath, ['--check', tmpPath], { encoding: 'utf8' });
  fs.rmSync(tmpDir, { recursive: true, force: true });
  if (result.status === 0) return;
  // node's report starts "<path>:<line>", and names the error on a line of its
  // own, e.g. "SyntaxError: Identifier 'clamp' has already been declared".
  const report = (result.stderr || '').trim();
  const error = report.split('\n').find((l) => /^\w*Error\b/.test(l)) || report || 'unknown error';
  const at = /^.*?:(\d+)/.exec(report);
  const lines = script.split('\n');
  let where = 'an unknown file';
  if (at) {
    const markers = lines.slice(0, parseInt(at[1], 10)).filter((l) => l.includes('// #inclusion src/'));
    if (markers.length) where = markers[markers.length - 1].trim().split(/\s+/)[2];
  }
  console.error(`Error: build/podium.html's script won't run: ${error}, in ${where}'s part of it.`);
  // For a name declared twice, say where it's declared: lines in src/ that
  // declare it at the top level (at column 0, as top-level code in src/ is written).
  const nameMatch = /Identifier '([^']+)' has already been declared/.exec(error);
  if (nameMatch) {
    const name = nameMatch[1];
    const declares = new RegExp('^(export\\s+)?(let|const|var|class|(async\\s+)?function\\*?)\\s+'
      + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b');
    const files = [...new Set(lines.filter((l) => l.includes('// #inclusion src/'))
      .map((l) => l.trim().split(/\s+/)[2]))].sort();
    for (const file of files) {
      readTextNormalized(file).split('\n').forEach((line, n) => {
        if (declares.test(line)) console.error(`  ${file}:${n + 1}: ${line.replace(/\s+$/, '')}`);
      });
    }
    console.error('  In the build, every file in src/ shares one top-level scope: rename one of them.');
  }
  process.exit(1);
}

// Generate the PWA icons from the page's SVG, with ImageMagick's CLI. (The old
// build.py tried the cairosvg python package first; the Node build keeps one
// external tool for this, and says how to get it when it is missing.)
// The piano glyph is the stylized music symbol "p".
const PIANO_GLYPH_PATH = 'M274 274C243 274 221 264 203 248C189 236 186 228 182 228C177 228 180 235 171 252C164 264 149 273 123 273C64 273 32 231 1 174C-4 165 -6 160 -6 155C-6 148 -1 144 5 144C12 144 16 150 21 159C50 209 70 235 88 235C96 235 99 230 99 223C99 215 96 205 93 198L-30 -107C-33 -115 -35 -117 -45 -117H-76C-85 -117 -89 -121 -89 -130C-89 -138 -85 -142 -77 -142H116C125 -142 129 -138 129 -129C129 -121 125 -117 117 -117H77C71 -117 68 -117 68 -114C68 -113 69 -110 70 -107L115 5C117 10 119 17 124 17C129 17 132 7 148 -1C162 -8 175 -10 192 -10C288 -10 366 90 366 185C366 243 330 274 274 274ZM247 237C264 237 270 222 270 200C270 151 217 24 169 24C152 24 144 35 144 56C144 77 152 97 163 125L183 174C197 208 223 237 247 237Z';

function buildIcons() {
  if (args.verbose) console.log('Generating PWA icons...');
  fs.mkdirSync('build/icons', { recursive: true });

  // PWA icon with maskable safe zone (80% size centered = 20% padding)
  const podiumIconSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="{size}" height="{size}">
  <rect width="24" height="24" fill="#2d3748"/>
  <g transform="translate(2.4, 2.4) scale(0.8)">
    <path fill="#aaaaaa" stroke="#fff" stroke-width=".6" stroke-linejoin="round"
      d="M4 23v-3h16v3h1.5h-19Z M7 20v-14h10v14 M7 12h-2l-3 -10 h20l-3 10h-2"/>
    <path fill="#000" transform="translate(9.8, 13.5) scale(0.015, -0.015)" d="${PIANO_GLYPH_PATH}"/>
  </g>
</svg>`;

  // On Windows "convert.exe" in System32 is the NTFS file-system converter,
  // not ImageMagick, so only accept an ImageMagick "magick"/"convert" that is
  // not the system one.
  let convert = which('magick');
  if (!convert) {
    for (const candidate of [which('convert'), 'C:\\Program Files\\ImageMagick\\convert.exe']) {
      if (candidate && !candidate.toLowerCase().includes('system32') && fs.existsSync(candidate)) {
        convert = candidate;
        break;
      }
    }
  }

  let pwaIconsGenerated = false;
  if (convert) {
    for (const size of [192, 512]) {
      const svgFile = `build/icons/icon${size}.svg`;
      fs.writeFileSync(svgFile, podiumIconSvg.replaceAll('{size}', String(size)), 'utf8');
      const result = spawnSync(convert, ['-background', '#2d3748', svgFile,
        '-resize', `${size}x${size}`, '-depth', '8',
        '-type', 'TrueColor', `build/icons/icon${size}.png`], { stdio: 'ignore' });
      try { fs.rmSync(svgFile); } catch { /* already gone */ }
      if (result.status !== 0 || !fs.existsSync(`build/icons/icon${size}.png`)) {
        // A "convert" that exists but is not ImageMagick (or failed): don't
        // claim the icons were generated.
        pwaIconsGenerated = false;
        break;
      }
      pwaIconsGenerated = true;
    }
    if (pwaIconsGenerated && args.verbose) console.log('  Generated PWA icons using ImageMagick');
  } else {
    if (args.verbose) console.log('  Warning: Could not generate PWA icons (install ImageMagick)');
  }

  if (!pwaIconsGenerated) {
    console.log('  NOTE: PWA icons not generated. Install ImageMagick (https://imagemagick.org)');
  }
}

// ---------- certificate ----------

// The dev certificate, in pure javascript (certgen.js): no openssl needed.
function buildCert() {
  // Build the SAN list entirely at runtime, so nothing host-specific is committed:
  //   - localhost / 127.0.0.1 (always)
  //   - this machine's short hostname and its <hostname>.local mDNS name
  //     (an iPad on the same network can resolve .local, and it's stable across DHCP)
  //   - every current LAN IPv4 address
  //   - anything passed via --cert-host (comma-separated IPs and/or names)
  const dnsNames = new Set(['localhost']);
  const ipAddrs = new Set(['127.0.0.1']);
  const host = os.hostname().split('.')[0];
  if (host) { dnsNames.add(host); dnsNames.add(host + '.local'); }
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const addr of addrs || []) {
      if ((addr.family === 'IPv4' || addr.family === 4) && !addr.internal) ipAddrs.add(addr.address);
    }
  }
  for (const entry of args.cert_host.split(',').map((h) => h.trim()).filter(Boolean)) {
    if (/^\d+\.\d+\.\d+\.\d+$/.test(entry)) ipAddrs.add(entry);
    else dnsNames.add(entry);
  }
  const san = [...dnsNames].sort().map((n) => `DNS:${n}`)
    .concat([...ipAddrs].sort().map((ip) => `IP:${ip}`)).join(',');
  console.log(`  Certificate SAN: ${san}`);

  // Persistent local development CA. Install devCA.pem on each test device ONCE
  // (iPad: get the file onto it, then Settings > General > VPN & Device Management
  // to install the profile, and Settings > General > About > Certificate Trust
  // Settings to enable full trust). The leaf below is signed by it, so you can
  // re-run --cert any time (new IP, new --cert-host) WITHOUT re-touching the device.
  let caPrivateKey;
  if (fs.existsSync('devCA.pem') && fs.existsSync('devCA-key.pem')) {
    caPrivateKey = crypto.createPrivateKey(fs.readFileSync('devCA-key.pem'));
  } else {
    console.log('  Creating local dev CA -> devCA.pem  (install this on your test devices)');
    const ca = certgen.createDevCA();
    caPrivateKey = ca.privateKey;
    fs.writeFileSync('devCA-key.pem', caPrivateKey.export({ type: 'pkcs8', format: 'pem' }));
    fs.writeFileSync('devCA.pem', certgen.toPem('CERTIFICATE', ca.der));
  }

  // Leaf cert, signed by the CA. iOS Safari rejects TLS server certs valid for
  // more than 398 days, so keep it short.
  const leaf = certgen.createLeafCert({
    caPrivateKey, caSubjectCn: 'Podium Dev CA',
    dnsNames: [...dnsNames], ipAddrs: [...ipAddrs], days: 397,
  });
  fs.writeFileSync('key.pem', leaf.privateKey.export({ type: 'pkcs8', format: 'pem' }));
  fs.writeFileSync('cert.pem', certgen.toPem('CERTIFICATE', leaf.der));
  console.log('  Wrote cert.pem + key.pem (leaf signed by devCA.pem).');
}

// ---------- guide ----------

function buildGuide() {
  const GUIDEBOOK_PATH = 'doc/Guidebook.html';
  const INDEX_BEGIN = '<!-- BEGIN KEYWORD INDEX -->';
  const INDEX_END = '<!-- END KEYWORD INDEX -->';

  // Curated keywords: body-text terms not found in headings.
  // Maps keyword -> list of anchor IDs.
  const CURATED_KEYWORDS = {
    "Analysis": ["howto-study"],
    "Annotations": ["ink", "quick-start"],
    "Aspect ratio": ["ink-edit"],
    "Auto scrolling": ["more-autoscroll", "layout-horizontal", "layout-vertical"],
    "Bookmarks": ["bookmarks", "table-marked"],
    "Bravura font": ["ink-symbols"],
    "Browser extension": ["running"],
    "Browser tab naming": ["interface"],
    "Cell auto-deactivation": ["auto-deactivation"],
    "Cell locking": ["cell-locking", "ink"],
    "Cloud storage": ["score-open-save"],
    "Color chooser": ["ink-pen-pencil", "page-add"],
    "Conducting patterns": ["more-metronome"],
    "Copy-protected PDF": ["score-open-save", "score-print", "page-merge"],
    "Credits": ["credits", "app-about"],
    "Cross-instance sharing": ["page-export-import"],
    "CSS pixels": ["layout-book", "layout-horizontal"],
    "Dark theme": ["app-theme"],
    "Delcamp": ["running"],
    "Display quality": ["score-details"],
    "Drag and drop": ["score-open-save", "ink-cut-copy-paste"],
    "Dropbox": ["score-open-save"],
    "E-reader": ["overture"],
    "Editions, comparing": ["howto-study"],
    "Equal temperament": ["more-piano"],
    "Expand mode": ["score-details"],
    "Export": ["page-export-import"],
    "File System Access API": ["score-saving"],
    "Fingerings": ["howto-practice"],
    "Fling gesture": ["interface", "turning-pages"],
    "Foot pedal": ["foot-pedal", "page-numbers"],
    "Full screen": ["app-screen", "interface"],
    "Gestures": ["interface"],
    "Glass theme": ["app-theme"],
    "Google Drive": ["score-open-save"],
    "Grip": ["grip"],
    "Group selection": ["ink-edit"],
    "Images, importing": ["ink-cut-copy-paste"],
    "IMSLP": ["running", "howto-study"],
    "Import": ["page-export-import"],
    "Inner ring": ["menu"],
    "Installation": ["running"],
    "Keyboard shortcuts": ["page-numbers"],
    "Language": ["language"],
    "Light theme": ["app-theme"],
    "Line drawing": ["ink-pen-pencil"],
    "Live mode": ["more-review"],
    "Local storage": ["app-storage"],
    "Long press": ["interface"],
    "Magnify": ["page-magnify"],
    "Manuscript paper": ["page-flatten", "ink-rastrum"],
    "Margins, trimming": ["page-crop"],
    "Merge": ["page-merge"],
    "Metadata": ["score-details"],
    "Microphone": ["more-review", "more-piano"],
    "Mouse controls": ["interface"],
    "Musicology": ["howto-study"],
    "Mutopia": ["running"],
    "Navigation": ["quick-start", "layout-book"],
    "Offline use": ["running"],
    "OneDrive": ["score-open-save"],
    "Opacity": ["ink-pen-pencil", "page-add"],
    "Open source": ["overture"],
    "Outer ring": ["menu"],
    "Page numbers": ["page-numbers", "layout-book"],
    "Page ordering": ["layout-table"],
    "Page range": ["score-print"],
    "Page sizing": ["score-details"],
    "Page Turning": ["turning-pages"],
    "Pager": ["turning-pages"],
    "Paste buffer": ["ink-cut-copy-paste"],
    "PDF files": ["score-open-save", "overture"],
    "Pinch-zoom": ["interface", "layout-book"],
    "Pitch detector": ["more-piano"],
    "Playback": ["more-review"],
    "Practice": ["howto-practice"],
    "Practice scores": ["page-export-import"],
    "Print": ["score-print"],
    "Privacy": ["page-export-import", "app-storage"],
    "Progressive Web App (PWA)": ["running"],
    "Quarter Turn": ["crop-straighten"],
    "Recent files": ["score-open-save", "app-storage"],
    "Recording": ["more-review"],
    "Reorder pages": ["layout-table"],
    "Resize": ["interface"],
    "Revert to saved": ["score-open-save"],
    "Roman numerals": ["page-numbers"],
    "Rotating rings": ["interface"],
    "Salamander Grand Piano": ["more-piano"],
    "Sections": ["table-marked"],
    "Set lists": ["howto-setlists", "page-merge"],
    "Scrubber": ["more-review"],
    "Shared buffer": ["page-export-import"],
    "Sliders": ["interface"],
    "SMuFL": ["ink-symbols"],
    "Snap scrolling": ["layout-horizontal", "layout-vertical"],
    "Spectrogram": ["more-review"],
    "Split times": ["more-stopwatch"],
    "Staff space": ["ink-rastrum", "ink-symbols"],
    "Staves": ["ink-rastrum"],
    "Straightening scans": ["crop-straighten"],
    "Sustain mode": ["more-piano"],
    "Symbol library": ["ink-symbols"],
    "Tablature": ["ink-rastrum"],
    "Tablets": ["howto-tablet", "pwa"],
    "Temperament": ["more-piano"],
    "Timbre": ["more-piano"],
    "Transform handles": ["ink-edit"],
    "Translation": ["language"],
    "Tuner": ["more-piano"],
    "Tuning": ["howto-practice", "more-piano"],
    "Undo history": ["ink-undo", "page-undo"],
    "Waveform": ["more-review"],
    "YIN pitch detection": ["more-piano"],
    "Zoom": ["page-magnify", "interface"],
  };

  // Python's open(..., 'r', encoding='utf-8') reads with universal newlines.
  let guideHtml = readTextNormalized(GUIDEBOOK_PATH);

  // Extract headings in order of appearance -> (anchor_id, section_label, heading_text)
  const headings = [];
  let currentChapterLabel = 'Ch.1';
  let currentSectionLabel = 'Ch.1';

  const pattern = /<section\s+id="([^"]+)"[^>]*>\s*<h2>(.+?)<\/h2>|<h3\s+id="([^"]+)">(?:(\d+\.\d+)\s+)?(?:.+?:\s+)?(.+?)<\/h3>|<h4\s+id="([^"]+)">(.+?)<\/h4>/g;
  let m;
  while ((m = pattern.exec(guideHtml)) !== null) {
    if (m[1] !== undefined) {
      // h2 / section
      const aid = m[1];
      // Remove HTML tags to parse chapter name correctly
      const cleanText = m[2].replace(/<[^>]+>/g, '').trim();
      // A chapter is labelled by its number ("Ch.3"); an unnumbered section, such as
      // the Overture or Credits, by its own heading
      const ch = /^Chapter (\d+)/.exec(cleanText);
      const label = ch ? `Ch.${ch[1]}` : cleanText;
      currentChapterLabel = label;
      currentSectionLabel = label;
      headings.push([aid, label, cleanText]);
    } else if (m[3] !== undefined) {
      // h3 (unnumbered: its chapter's label)
      const aid = m[3];
      const label = m[4] || currentChapterLabel;
      // Keep raw text (with HTML/SVG) to preserve icons
      currentSectionLabel = label;
      headings.push([aid, label, m[5]]);
    } else if (m[6] !== undefined) {
      // h4: "Grip (center circle)" -> "Grip"
      headings.push([m[6], currentSectionLabel, m[7].replace(/\s*\([^)]*\)$/, '')]);
    }
  }

  const sectionLabels = new Map();
  for (const [aid, label] of headings) sectionLabels.set(aid, label);

  // Auto-extract index terms from headings
  const headingTerms = new Map(); // term -> Set of anchor ids
  for (const [aid, label, text] of headings) {
    if (text === 'Overture' || text === 'Quick Start' || text === 'About the Author') continue;
    if (text.startsWith('Chapter ')) {
      const i = text.indexOf(': ');
      if (i !== -1) {
        const term = text.slice(i + 2);
        if (!headingTerms.has(term)) headingTerms.set(term, new Set());
        headingTerms.get(term).add(aid);
      }
      continue;
    }
    if (text.startsWith('Recommended ')) continue;
    // Separate trailing SVG icons before splitting comma-separated terms ("A, B, and C")
    const svgs = text.match(/<svg\b[^>]*>.*?<\/svg>/g) || [];
    const plain = text.replace(/<svg\b[^>]*>.*?<\/svg>/g, '').trim();
    let subs = plain.split(',').map((t) => t.trim().replace(/^and /, ''));
    subs = subs.filter((s) => s.length >= 2);
    const withMargin = (svg, first) => {
      svg = svg.replace(/\s*style="margin-left:0\.3em"/g, '');
      return first ? svg.replace('class="gb-icon"', 'class="gb-icon" style="margin-left:0.3em"') : svg;
    };
    for (let i = 0; i < subs.length; i++) {
      let term;
      if (svgs.length && svgs.length === subs.length) {
        term = subs[i] + withMargin(svgs[i], true);
      } else if (svgs.length && subs.length === 1) {
        term = subs[0] + svgs.map((s, j) => withMargin(s, j === 0)).join('');
      } else {
        term = subs[i];
      }
      if (!headingTerms.has(term)) headingTerms.set(term, new Set());
      headingTerms.get(term).add(aid);
    }
  }

  const stripHtml = (t) => t.replace(/<[^>]+>/g, '').trim();

  // Merge heading terms with curated keywords, normalizing by plain text lowercase
  const entries = new Map(); // normalized key -> [term, Set of anchor ids]
  for (const [term, anchors] of headingTerms) {
    const normKey = stripHtml(term).toLowerCase();
    if (entries.has(normKey)) {
      const entry = entries.get(normKey);
      for (const a of anchors) entry[1].add(a);
      if (term.includes('<svg')) {
        let existing = entry[0];
        for (const s of term.match(/<svg\b[^>]*>.*?<\/svg>/g) || []) {
          const sBare = s.replace(/\s*style="margin-left:0\.3em"/g, '');
          if (!existing.replace(/\s*style="margin-left:0\.3em"/g, '').includes(sBare)) {
            let add = sBare;
            if (!existing.includes('<svg')) {
              add = add.replace('class="gb-icon"', 'class="gb-icon" style="margin-left:0.3em"');
            }
            existing += add;
          }
        }
        entry[0] = existing;
      }
    } else {
      entries.set(normKey, [term, new Set(anchors)]);
    }
  }

  for (const [term, anchors] of Object.entries(CURATED_KEYWORDS)) {
    const normKey = stripHtml(term).toLowerCase();
    if (entries.has(normKey)) {
      const entry = entries.get(normKey);
      for (const a of anchors) entry[1].add(a);
      if (term.includes('<')) entry[0] = term;
    } else {
      entries.set(normKey, [term, new Set(anchors)]);
    }
  }

  // Reconstruct the final entries, keyed by display term.
  const finalEntries = new Map();
  for (const item of entries.values()) finalEntries.set(item[0], item[1]);

  // Validate anchor references
  const allIds = new Set([...guideHtml.matchAll(/id="([^"]+)"/g)].map((g) => g[1]));
  for (const [term, anchors] of finalEntries) {
    for (const anchor of anchors) {
      if (!allIds.has(anchor)) {
        console.error(`  WARNING: index keyword "${term}" references missing anchor #${anchor}`);
      }
    }
  }

  // Generate index HTML
  const sortedTerms = [...finalEntries.keys()].sort((a, b) => {
    const ka = stripHtml(a).toLowerCase();
    const kb = stripHtml(b).toLowerCase();
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
  const groups = new Map();
  for (const term of sortedTerms) {
    const firstLetter = stripHtml(term)[0].toUpperCase();
    if (!groups.has(firstLetter)) groups.set(firstLetter, []);
    groups.get(firstLetter).push(term);
  }

  const lines = [INDEX_BEGIN, '<nav id="keyword-index">', '    <style>',
    '        #keyword-index h2 { border-bottom: none; margin-top: 0; }',
    '        .idx-letter {',
    '            font-size: 1.3em; font-weight: bold; color: #2c3e50;',
    '            margin: 1.2em 0 0.3em; border-bottom: 1px solid #dee2e6;',
    '            padding-bottom: 0.2em;',
    '        }',
    '        .idx-letter:first-of-type { margin-top: 0.5em; }',
    '        #keyword-index dl { margin: 0; columns: 2; column-gap: 2em; }',
    '        #keyword-index dt { display: inline; font-weight: 500; color: #333; }',
    '        #keyword-index dd { display: inline; margin: 0; }',
    '        #keyword-index dd::after { content: ""; display: block; }',
    '        #keyword-index dd a { font-size: 0.9em; }',
    '        @media print { #keyword-index { page-break-before: always; } }',
    '        @media (max-width: 600px) { #keyword-index dl { columns: 1; } }',
    '    </style>', '    <h2>Index</h2>'];

  for (const letter of [...groups.keys()].sort()) {
    lines.push(`    <div class="idx-letter">${letter}</div>`);
    lines.push('    <dl>');
    for (const term of groups.get(letter)) {
      const labelOf = (a) => (sectionLabels.has(a) ? sectionLabels.get(a) : a);
      const sortedAnchors = [...finalEntries.get(term)].sort((a, b) => {
        const ka = labelOf(a);
        const kb = labelOf(b);
        return ka < kb ? -1 : ka > kb ? 1 : 0;
      });
      const refs = sortedAnchors.map((a) => `<a href="#${a}">${labelOf(a)}</a>`).join(', ');
      lines.push(`        <dt>${term}</dt><dd> &mdash; ${refs}</dd>`);
    }
    lines.push('    </dl>');
  }

  lines.push('    <a href="#toc" class="back-to-toc">&uarr; Back to Table of Contents</a>',
    '</nav>', INDEX_END);
  const indexHtml = lines.join('\n');

  // Add Index entry to TOC if not present
  const tocEnd = guideHtml.indexOf('</nav>');
  if (tocEnd === -1) fail('Error: doc/Guidebook.html has no </nav> (table of contents).');
  if (!guideHtml.slice(0, tocEnd).includes('#keyword-index')) { // (as its last entry)
    // Python's rindex('</ul>', 0, toc_end) searches the slice, so the match must
    // end by toc_end; lastIndexOf takes a start position, so bound it by the
    // needle's length.
    const ulEnd = guideHtml.lastIndexOf('</ul>', tocEnd - '</ul>'.length);
    if (ulEnd === -1) fail('Error: doc/Guidebook.html has no </ul> before the table of contents.');
    guideHtml = guideHtml.slice(0, ulEnd)
      + '    <li><a href="#keyword-index">Index</a></li>\n    '
      + guideHtml.slice(ulEnd);
  }

  // Insert or replace index (idempotent). Written with LF endings (as on Linux;
  // git normalizes line endings on commit either way).
  if (guideHtml.includes(INDEX_BEGIN)) {
    const beginAt = guideHtml.indexOf(INDEX_BEGIN);
    const endAt = guideHtml.indexOf(INDEX_END);
    if (endAt === -1) fail('Error: doc/Guidebook.html has an index start marker but no end marker.');
    guideHtml = guideHtml.slice(0, beginAt) + indexHtml + guideHtml.slice(endAt + INDEX_END.length);
  } else {
    guideHtml = guideHtml.split('</body>').join('\n' + indexHtml + '\n\n</body>');
  }

  // build.py writes the Guidebook in text mode, so Python translates '\n' to
  // os.linesep (CRLF on Windows). Match that so git with core.autocrlf=true
  // sees the line endings it expects in the working copy.
  fs.writeFileSync(GUIDEBOOK_PATH, guideHtml.replaceAll('\n', os.EOL), 'utf8');

  if (args.verbose) console.log(`-- Guidebook index (re)built: ${entries.size} entries`);
}

// ---------- steps ----------

function requireYinWorklet() {
  // The --podium step packages src/yin.js, which includes build/yin-worklet.js.
  // Without the worklet there, say so here, where the cause is clear, rather
  // than as a missing-file error deep in the Packager.
  if (!fs.existsSync(path.join('build', 'yin-worklet.js'))) {
    fail("Error: build/yin-worklet.js does not exist. Run 'node build.js --yin' to build it.");
  }
}

if (args.font) buildFont();
if (args.sample) buildSample();
if (args.yin) buildYin();
if (args.podium) {
  requireYinWorklet();
  // Build the 1-file, all-included version of podium as "build/podium.html":
  buildPodiumPage('build/podium.html');
  if (args.verbose) console.log('-- podium.html (re)built.');
  buildIcons();
}
if (args.cert) buildCert();
if (args.guide) buildGuide();