#!/bin/env python3
import argparse
import base64
import gzip
import shutil
import zlib
from io import StringIO
from io import BytesIO
import os
import pdb
import socket
import sys
import subprocess


if len(sys.argv) == 1:
   args = argparse.Namespace(verbose=True, font=True, sample=True, podium=True, yin=True, guide=True, cert=False, clean=False, cert_host='') ;
else:
  parser = argparse.ArgumentParser()
  parser.add_argument('-s','--sample', action='store_true', help='(re)build build/sample.js')
  parser.add_argument('-f','--font', action='store_true', help='(re)build build/font.js')
  parser.add_argument('-p','--podium', action='store_true', help='(re)build build/podium.html')
  parser.add_argument('-y','--yin', action='store_true', help='(re)build build/yin.js')
  parser.add_argument('-g','--guide', action='store_true', help='(re)build guidebook keyword index')
  parser.add_argument('--certificate', '--cert', action='store_true', dest='cert', help='(re)build certificate')
  parser.add_argument('--cert-host', dest='cert_host', default='', help='comma-separated extra SAN hosts (IPs and/or names) to add to the dev certificate')
  parser.add_argument('-c','--clean', action='store_true', help='clean build artifacts from build/')
  parser.add_argument('-v','--verbose', action='store_true')
  args = parser.parse_args()

if args.clean:
    #################################
    #      Clean build artifacts    #
    #################################
    import shutil

    if args.verbose: print('Cleaning build artifacts...')

    # Remove build directory contents
    if os.path.exists('build'):
        shutil.rmtree('build')
        if args.verbose: print('Removed build/')

    if args.verbose: print('Clean complete.')
    sys.exit(0)

os.makedirs('build', exist_ok=True)

def build_yin(args):
    print("Building YIN worklet...")

    # Step 1: Compile WASM using emcc
    yin_wasm_path = os.path.join('build', 'yin.wasm')
    if args.verbose: print("  1. Compiling yin-wasm.c to yin.wasm with emcc...")
    result = subprocess.run([
        'emcc', os.path.join('src', 'yin-wasm.c'),
        '-o', yin_wasm_path,
        '-s', 'WASM=1',
        '-s', 'STANDALONE_WASM',
        '-s', 'EXPORTED_FUNCTIONS=["_yinf0"]',
        '-Wl,--no-entry',
        '-O3'
    ], capture_output=True, text=True)
    if result.returncode != 0:
        print("     emcc compilation failed!", file=sys.stderr)
        print(result.stderr, file=sys.stderr)
        sys.exit(1)
    if args.verbose: print("     emcc compilation successful.")

    # Step 2: Write build/yin-wasm.b64 (raw base64 text)
    b64_path = os.path.join('build', 'yin-wasm.b64')
    if args.verbose: print(f"  2. Writing {b64_path}...")
    with open(yin_wasm_path, 'rb') as f:
        wasm_b64 = base64.b64encode(f.read()).decode('ascii')
    with open(b64_path, 'w') as f:
        f.write(wasm_b64)

    # Step 3: Build build/yin-worklet.js via Packager (embeds b64 via 'as' verb)
    worklet_output_path = os.path.join('build', 'yin-worklet.js')
    if args.verbose: print(f"  3. Packaging src/yin-worklet.js -> {worklet_output_path}...")
    build(os.path.join('src', 'yin-worklet.js'), worklet_output_path)

    if args.verbose: print(f"-- {worklet_output_path} (re)built")


if args.font:
    #################################
    #      (re)build font.js        #
    #################################

    # Build the embedded font (build/Brava.otf) from pristine lib/BravuraText.otf.
    from build_font import build_brava
    build_brava()

    outFileName = 'build/font.js'

    with open(outFileName, 'wb') as outFile:
        outFile.write(b"""
  { window.fontData = {} ;

    // Brava, our Bravura Text (see build_font.py): CSS family "Brava", PDF font "Music Symbols"
    const bravaBase64 = \"""")

        with open('build/Brava.otf','rb') as inFile:
            outFile.write(base64.b64encode(inFile.read()))

        outFile.write(b"""\";

    let fontFile = new FontFace("Brava", "url(data:font/otf;charset=utf-8;base64," + bravaBase64 + ")");
    document.fonts.add(fontFile);
    await fontFile.load();

    // Lazy loading: convert base64 to Uint8Array only when PDF-lib needs it
    window.fontData["Music Symbols"] = function() {
      if (!this._bytes) {
        const binary = atob(bravaBase64);
        this._bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
          this._bytes[i] = binary.charCodeAt(i);
        }
      }
      return this._bytes;
    }.bind({});

    // Inter: the interface font (not offered by the Text tool, so no PDF-lib data). One
    // variable file holds every weight. lib/Inter-LGC.woff2 is Inter 4.001 (google/fonts:
    // ofl/inter) with its optical size fixed at 14, cut down to Latin, Greek and Cyrillic:
    //   python3 -m fontTools.varLib.instancer "Inter[opsz,wght].ttf" opsz=14 -o Inter-wght.ttf
    //   python3 -m fontTools.subset Inter-wght.ttf --flavor=woff2 --output-file=Inter-LGC.woff2
    //     --unicodes=U+0000-024F,U+0300-036F,U+0370-03FF,U+0400-04FF,U+1E00-1EFF,U+2000-206F,U+20A0-20CF,U+2100-214F,U+2190-21FF,U+2212
    const interBase64 = \"""")

        with open('lib/Inter-LGC.woff2','rb') as inFile:
            outFile.write(base64.b64encode(inFile.read()))

        outFile.write(b"""\";

    let interFont = new FontFace("Inter", "url(data:font/woff2;base64," + interBase64 + ")", { weight: "100 900" });
    document.fonts.add(interFont);
    await interFont.load();

    // Patrick Hand font
    const patrickHandBase64 = \"""")

        with open('lib/PatrickHand-Regular.ttf','rb') as inFile:
            outFile.write(base64.b64encode(inFile.read()))

        outFile.write(b"""\";

    let patrickHandFont = new FontFace("Patrick Hand", "url(data:font/ttf;charset=utf-8;base64," + patrickHandBase64 + ")");
    document.fonts.add(patrickHandFont);
    await patrickHandFont.load();

    // Store Patrick Hand data for PDF-lib
    window.fontData["Patrick Hand"] = function() {
      if (!this._bytes) {
        const binary = atob(patrickHandBase64);
        this._bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
          this._bytes[i] = binary.charCodeAt(i);
        }
      }
      return this._bytes;
    }.bind({});
  }
  """)

    if args.verbose: print(f'-- {outFileName} (re)built')

if args.sample:
    #################################
    #        (re)build sample.js    #
    #################################

    if shutil.which('ffmpeg') == None:
         sys.exit("Fatal error: building samples requires ffmpeg executable in your path.") ;

    import glob

    # define the path to where SalamanderGrandPianoV3 wav files are located:
    root = 'lib/Salamander' ;
    # initial cleanup
    # Define the samples we will package as 
    # ASPN:midi number items.
    # The standard 88-key piano range is A0-C8, but
    # we currentlty only use typical harpsichord/fortepiano
    # range of f1-f6.  The Salamander samples include
    # A,C,Ds, and Fs within each octave: intervening pitches
    # must be generated programmatically.
    notes = {
     'F#1':'30',
     'A1' :'33',
     'C2' :'36',
     'D#2':'39',
     'F#2':'42',
     'A2' :'45',
     'C3' :'48',
     'D#3':'51',
     'F#3':'54',
     'A3' :'57',
     'C4' :'60',
     'D#4':'63',
     'F#4':'66',
     'A4' :'69',
     'C5' :'72',
     'D#5':'75',
     'F#5':'78',
     'A5' :'81',
     'C6' :'84',
     'D#6':'87',
    }

    # covert .wav sample files to mp3.
    # Duration will be 2.25s.
    for note in notes:
        ifname = os.path.join(root, note + 'v8.wav')
        ofname = notes[note] + '.mp3'
        try:
            os.remove(ofname)
        except OSError:
            pass
        if args.verbose: print(f"Converting {ifname} to {ofname}")
        subprocess.run(['ffmpeg', '-i', ifname, '-acodec', 'libmp3lame', '-t', '2.25s',
                        '-ac', '2', '-b:a', '128k', '-ar', '22050', ofname],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    #  package mp3 files in javascript module:
    outFileName = 'build/sample.js'
    with open(outFileName,'wb') as outFile:
        outFile.write(b"""/** Salamandar piano samples as base64 MP3 **/\n
// +skip
export {pianoSamples}
// -skip
""")
        outFile.write(b'let pianoSamples={\n') ;
        for fileName in sorted(glob.iglob('*.mp3')):
            varName = fileName.split('.')[0]
            with open(fileName,'rb') as inFile:
                if args.verbose: print(f'Converting {fileName} to base64 and adding to {outFileName}')
                data = base64.b64encode(inFile.read())
                outFile.write(bytes(varName,'utf-8'))
                outFile.write(b':atob("') ;
                outFile.write(data)
                outFile.write(b'"),\n')
        outFile.write(b'}\n');

    # clean up
    for note in notes:
      ofname = notes[note] + '.mp3'
      try:
        os.remove(ofname)
      except OSError:
        pass

# Define Packager class (used by both --podium and --ext builds)
import shutil

class Packager(object):

    inSkip = False
    inComment = False
    inString = False
    inTemplateLiteral = False

    def __init__(self, inFileName, inFileObj, outFileObj):
        if args.verbose: print(f'packaging {inFileName}') ;
        lineNumber = 0
        for line in inFileObj:
            lineNumber += 1
            # process skip directive
            if "// +skip" in line:
                self.inSkip = True
            elif "// -skip" in line:
                self.inSkip = False
            if self.inSkip:
                continue
            # process "<!--[" and "]-->": xml comments
            # surrounding square brackets. These lines
            # are simply stripped from the output..this
            # allows commenting out html for "unprocessed"
            # files, while uncommenting them in the
            # "processed" file.
            if "<!--[" in line:
              continue ;
            if "]-->" in line:
              continue ;
            # process "// #write directive:
            # Look for line like this: // #write blah blah blah
            # When found, write "blah blah blah" (or whatever) to
            # the output
            if "// #write " in line:
               outFileObj.write(line.replace("// #write ","")) ;
               continue ;
            # Process included file directive:
            # Look for lines like this: // #include build/score.js 
            #   or // #include build.score.js deflateAs
            # When found, include the given file in the output.
            if "// #include " in line: 
                includedFilePath = line.split()[2] ;
                if args.verbose: print("including ", includedFilePath) ;
                outFileObj.write(line.replace("#include","#inclusion", 1)) ;
                with open(includedFilePath, encoding="utf-8") as includedFileObj:
                    if "minified" in line:
                        Packager(includedFilePath, includedFileObj, outFileObj)
                    elif "deflateAs" in line:
                        stringName = line.split()[-1] ;
                        self.deflateAs(stringName, includedFilePath, outFileObj) ;
                    elif "b64gzip" in line:
                        self.b64gzip(includedFilePath, outFileObj)
                    elif "urlBlob" in line:
                        urlName = line.split()[-1] ;
                        outFileObj.write(f"\n\nfunction {urlName}_func() {{\n") ;
                        shutil.copyfileobj(includedFileObj, outFileObj)
                        outFileObj.write("}\n") ;
                        outFileObj.write(f'let {urlName} = window.URL.createObjectURL(new Blob(["(" + {urlName}_func.toString() + ")"], {{type: "text/javascript"}}));\n');
                    elif "as" in line.split()[3:]:
                        varName = line.split()[-1] ;
                        content = includedFileObj.read()
                        escaped = content.replace('\\', '\\\\').replace('`', '\\`').replace('$', '\\$')
                        outFileObj.write(f'{varName} = `{escaped}`;\n')
                    else:
                        shutil.copyfileobj(includedFileObj, outFileObj)
                continue 
            # The source code uses only double-quoted strings, "":
            # (single quoted strings, '', are only used within double-quoted strings)
            # In javascript, double-quoted strings must not span multiple lines.
            # Template literals (backticks) CAN span multiple lines and can contain
            # double-quoted strings (like SVG attributes), so we track them separately.
            if self.inString and not self.inTemplateLiteral:
                print(f"Error at {inFileName}:{lineNumber}, unterminated string |{line}|")
            charCount = len(line)
            i = 0
            outLine = ''
            while i < charCount:
                char = line[i]

                # Not in a comment - check for strings and template literals
                if not self.inComment:
                    # Check if we're entering/exiting a template literal
                    if char == '`' and (i == 0 or line[i-1] != '\\'):
                        self.inTemplateLiteral = not self.inTemplateLiteral
                        outLine += char
                        i += 1
                        continue

                    # If we're in a template literal, just copy characters
                    # (don't track double quotes inside template literals)
                    if self.inTemplateLiteral:
                        outLine += char
                        i += 1
                        continue

                    # Check if we're entering/exiting a double-quoted string
                    if char == '"' and (i == 0 or line[i-1] != '\\'):  # Check for escaped quotes
                        self.inString = not self.inString
                        outLine += char
                        i += 1
                        continue

                    # If we're in a string, just copy the character
                    if self.inString:
                        outLine += char
                        i += 1
                        continue

                # Check for comments
                if i < charCount - 1:
                    nextChar = line[i+1]
                    if char == '/':
                        if nextChar == '/':
                            # Found a comment - emit everything up to here
                            outLine = outLine.strip()
                            if len(outLine) > 0:
                                outFileObj.write(outLine)
                                outFileObj.write('\n')
                            outLine = ''  # Clear outLine so it doesn't get written again after the loop
                            # Skip rest of line
                            break
                        if nextChar == '*':
                            self.inComment = True
                            i += 2
                            continue
                    if self.inComment and char == '*' and nextChar == '/':
                        self.inComment = False
                        i += 2
                        continue

                if not self.inComment:
                    outLine += char
                i += 1
            outLine = outLine.strip() ;
            if len(outLine) > 0:
                outFileObj.write(outLine)
                outFileObj.write('\n')
 
    def deflateAs(self, stringName, includedFilePath, outFileObj):
        # constents of includedFilePath:
        # gzip-compressed > base64 encoded > written to outFileObj
        # as contents of string variable with given name
        outFileObj.write(f'let {stringName} = "') ;
        with open(includedFilePath, 'rb') as inFile:
            fileContents = inFile.read()
            # mtime=0 keeps the embedded blob reproducible run to run; the
            # inflated payload is unaffected.
            fileContentsCompressed = gzip.compress(fileContents, mtime=0) # bytes object
            fileContentsB64 = base64.b64encode(fileContentsCompressed) # encoded bytes
            fileContentsUtf8 = fileContentsB64.decode('utf-8') 
            outFileObj.write(fileContentsUtf8) ;
        outFileObj.write('" ;\n') ;

# Helper function to build using Packager (used by both --podium and --ext builds)
def build(inFileName, outFileName):
    with open(inFileName, encoding="utf-8") as inFileObj:
        with open(outFileName,"w", encoding="utf-8") as outFileObj:
            Packager(inFileName, inFileObj, outFileObj)

if args.yin:
    build_yin(args)

# The page of the 1-file build is derived from the development page,
# src/pod.html, so that the two cannot drift apart (nor can the browser
# extension's page: ext/build.py derives it from src/pod.html the same way).
# Only what must differ is patched in: the license in full, the PWA links, the
# service worker, and the scripts, which are all included inline. Every patch
# must match exactly once: a change to pod.html that breaks one stops the build.
PODIUM_PAGE_INCLUDE = '      // #include src/main.js minified\n'
PODIUM_PAGE_PATCHES = [
    # the license, in full, follows the page's own license notice:
    ('<https:/\\/www.gnu.org/licenses/>.\n-->\n',
     '<https:/\\/www.gnu.org/licenses/>.\n-->\n\n<!--\n{LICENSE}-->\n'),
    ('    <title id="title">Podium</title>\n',
     '    <link rel="canonical" href="https://studiop5.org/podium">\n'
     '    <link rel="manifest" href="manifest.webmanifest" />\n'
     '    <link rel="apple-touch-icon" href="icon192.png">\n'
     '    <meta name="apple-mobile-web-app-capable" content="yes">\n'
     '    <meta name="apple-mobile-web-app-title" content="Podium">\n'
     '    <title id="title">Podium</title>\n'),
    # the libraries are included by main.js itself (see its #include's):
    ('    <script src="fabric.min.js"></script> \n', ''),
    ("    <script type=\"module\">import * as pdfjsLib from './pdf.min.mjs'; window.pdfjsLib = pdfjsLib;</script>\n", ''),
    ('    <script src="pdf-lib.min.js"></script> \n', ''),
    ('    <script src="fontkit.umd.min.js"></script> \n', ''),
    ('    <script src="main.js" type="module"></script> \n',
     '    <script>\n'
     '      // Register service worker for PWA functionality\n'
     "      if ('serviceWorker' in navigator) {\n"
     "        window.addEventListener('load', () => {\n"
     "          navigator.serviceWorker.register('sw.js')\n"
     '            .then(registration => {\n'
     "              console.log('Podium: Service Worker registered with scope:', registration.scope);\n"
     '            })\n'
     '            .catch(error => {\n'
     "              console.log('Podium: Service Worker registration failed:', error);\n"
     '            });\n'
     '        });\n'
     '      }\n'
     '    </script>\n'
     '    <script type="module">\n'
     + PODIUM_PAGE_INCLUDE +
     '    </script>\n'),
]

def build_podium_page(outFileName):
    with open("src/pod.html", encoding="utf-8") as f:
        page = f.read()
    with open("LICENSE", encoding="utf-8") as f:
        license = f.read()
    for old, new in PODIUM_PAGE_PATCHES:
        if page.count(old) != 1:
            sys.exit(f'Error: page patch target not found exactly once in src/pod.html: {old!r}')
        page = page.replace(old, new.replace('{LICENSE}', license))
    # Only main.js goes through the Packager. The page itself is written as is:
    # the Packager reads its input as javascript, and would strip, say, the
    # rest of any line of html text containing "//".
    head, tail = page.split(PODIUM_PAGE_INCLUDE)
    script = StringIO()
    Packager("src/pod.html", StringIO(PODIUM_PAGE_INCLUDE), script)
    script = script.getvalue()
    with open(outFileName, "w", encoding="utf-8") as outFileObj:
        outFileObj.write(head + script + tail)
    check_script(script)

def check_script(script):
    # Check that the 1-file build's script parses, and stop the build if it doesn't. The point is
    # the one error that can't happen while developing: in development each file in src/ is a
    # module with its own top-level scope, but the build pastes them all into one module script
    # (see Packager), so a top-level name (let, const, class or function) declared in two files
    # is declared twice. A browser then refuses to run the script at all, and PODIUM doesn't load.
    # The check is node's own parser (node --check), so it finds exactly what a browser would.
    # It reports where the error is: the Packager marks the start of each file it pastes in with a
    # "// #inclusion <path>" line, so the last marker of a file in src/ before the error's line
    # names its file. (Only src/ files count: yin.js pastes build/ files into itself, as strings.)
    # Without node, the check is skipped, with a warning.
    import re, tempfile
    node = shutil.which("node")
    if not node:
        print("Warning: node not found, so build/podium.html's script was not checked for errors "
              "such as a name declared in two files (see check_script in build.py)")
        return
    with tempfile.TemporaryDirectory() as tmp:
        path = os.path.join(tmp, "podium.mjs") # .mjs: node parses it as a module, as the page does
        with open(path, "w", encoding="utf-8") as f:
            f.write(script)
        result = subprocess.run([node, "--check", path], capture_output=True, text=True, encoding="utf-8")
    if result.returncode == 0:
        return
    # node's report starts "<path>:<line>", and names the error on a line of its own, e.g.
    # "SyntaxError: Identifier 'clamp' has already been declared"
    report = result.stderr.strip()
    error = next((l for l in report.splitlines() if re.match(r"\w*Error\b", l)), report or "unknown error")
    at = re.match(r".*?:(\d+)", report)
    lines = script.splitlines()
    where = "an unknown file"
    if at:
        markers = [l for l in lines[:int(at.group(1))] if "// #inclusion src/" in l]
        if markers: where = markers[-1].split()[2]
    print(f"Error: build/podium.html's script won't run: {error}, in {where}'s part of it.")
    # For a name declared twice, say where it's declared: lines in src/ that declare it at the top
    # level (at column 0, as top-level code in src/ is written).
    name = re.search(r"Identifier '([^']+)' has already been declared", error)
    if name:
        declares = re.compile(r"^(export\s+)?(let|const|var|class|(async\s+)?function\*?)\s+" + re.escape(name.group(1)) + r"\b")
        for file in sorted(set(l.split()[2] for l in lines if "// #inclusion src/" in l)):
            with open(file, encoding="utf-8") as f:
                for n, line in enumerate(f, 1):
                    if declares.match(line): print(f"  {file}:{n}: {line.rstrip()}")
        print("  In the build, every file in src/ shares one top-level scope: rename one of them.")
    sys.exit(1)

if args.podium:
    # Build 1-file, all-included version of podium as "build/podium.html":
    build_podium_page("build/podium.html")
    if args.verbose: print('-- podium.html (re)built.')

    # Generate PWA icons from SVG
    if args.verbose: print('Generating PWA icons...')
    os.makedirs('build/icons', exist_ok=True)

    # Use the same SVG as the extension, but with solid background and 20% safe zone padding for maskable icons.
    # the piano_glyph is the stylized music symbol "p": 
    piano_glyph_path = "M274 274C243 274 221 264 203 248C189 236 186 228 182 228C177 228 180 235 171 252C164 264 149 273 123 273C64 273 32 231 1 174C-4 165 -6 160 -6 155C-6 148 -1 144 5 144C12 144 16 150 21 159C50 209 70 235 88 235C96 235 99 230 99 223C99 215 96 205 93 198L-30 -107C-33 -115 -35 -117 -45 -117H-76C-85 -117 -89 -121 -89 -130C-89 -138 -85 -142 -77 -142H116C125 -142 129 -138 129 -129C129 -121 125 -117 117 -117H77C71 -117 68 -117 68 -114C68 -113 69 -110 70 -107L115 5C117 10 119 17 124 17C129 17 132 7 148 -1C162 -8 175 -10 192 -10C288 -10 366 90 366 185C366 243 330 274 274 274ZM247 237C264 237 270 222 270 200C270 151 217 24 169 24C152 24 144 35 144 56C144 77 152 97 163 125L183 174C197 208 223 237 247 237Z"

    # PWA icon with maskable safe zone (80% size centered = 20% padding)
    podium_icon_svg = '''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="{size}" height="{size}">
  <rect width="24" height="24" fill="#2d3748"/>
  <g transform="translate(2.4, 2.4) scale(0.8)">
    <path fill="#aaaaaa" stroke="#fff" stroke-width=".6" stroke-linejoin="round"
      d="M4 23v-3h16v3h1.5h-19Z M7 20v-14h10v14 M7 12h-2l-3 -10 h20l-3 10h-2"/>
    <path fill="#000" transform="translate(9.8, 13.5) scale(0.015, -0.015)" d="''' + piano_glyph_path + '''"/>
  </g>
</svg>'''

    pwa_icons_generated = False
    try:
        import cairosvg
        for size in [192, 512]:
            svg_content = podium_icon_svg.format(size=size)
            cairosvg.svg2png(bytestring=svg_content.encode('utf-8'),
                           write_to=f'build/icons/icon{size}.png',
                           output_width=size,
                           output_height=size)
        pwa_icons_generated = True
        if args.verbose: print('  Generated PWA icons using cairosvg')
    except (ImportError, OSError):
        # ImportError: cairosvg not installed. OSError: installed but its native
        # cairo library is missing (common on Windows). Either way, fall back.
        # Try ImageMagick as fallback. On Windows, "convert.exe" in System32 is the
        # NTFS file-system converter, not ImageMagick, so prefer "magick" and reject
        # a system32 "convert".
        convert = shutil.which('magick')
        if not convert:
            for candidate in [shutil.which('convert'), r'C:\Program Files\ImageMagick\convert.exe']:
                if candidate and 'system32' not in candidate.lower() and os.path.exists(candidate):
                    convert = candidate
                    break
        if convert:
            for size in [192, 512]:
                svg_content = podium_icon_svg.format(size=size)
                svg_file = f'build/icons/icon{size}.svg'
                with open(svg_file, 'w', encoding="utf-8") as f:
                    f.write(svg_content)
                result = subprocess.run([convert, '-background', '#2d3748', svg_file, '-resize',
                                f'{size}x{size}', '-depth', '8', '-type', 'TrueColor',
                                f'build/icons/icon{size}.png'],
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                os.remove(svg_file)
                # A "convert" that is not ImageMagick, or a failed run, must not
                # be reported as success.
                if result.returncode != 0 or not os.path.exists(f'build/icons/icon{size}.png'):
                    break
            else:
                pwa_icons_generated = True
                if args.verbose: print('  Generated PWA icons using ImageMagick')
        else:
            if args.verbose: print('  Warning: Could not generate PWA icons (install cairosvg or ImageMagick)')

    if not pwa_icons_generated:
        print('  NOTE: PWA icons not generated. Install cairosvg (pip install cairosvg) or ImageMagick')

if(args.cert):
    if shutil.which('openssl') == None:
         sys.exit("Fatal error: creating certificate requires openssl executable in your path.") ;
    import subprocess, re, socket
    # Build the SAN list entirely at runtime, so nothing host-specific is committed:
    #   - localhost / 127.0.0.1 (always)
    #   - this machine's short hostname and its <hostname>.local mDNS name
    #     (an iPad on the same network can resolve .local, and it's stable across DHCP)
    #   - this machine's current LAN IPv4 address(es)
    #   - anything passed via --cert-host (comma-separated IPs and/or names)
    dns_names = {"localhost"}
    ip_addrs  = {"127.0.0.1"}
    host = socket.gethostname().split('.')[0]
    if host: dns_names |= {host, host + ".local"}
    try:
        out = subprocess.run(['ip', '-4', '-o', 'addr', 'show'], capture_output=True, text=True).stdout
        ip_addrs |= set(re.findall(r'inet (\d+\.\d+\.\d+\.\d+)', out))
    except: pass
    # Cross-platform baseline for Windows/macOS (and any Linux without `ip`): a
    # connected UDP socket sends no packet; the kernel just picks the outbound
    # route, and getsockname() reports that route's local IPv4 -- the primary LAN
    # address an iPad on the network would reach. Python's stdlib has no
    # equivalent of listing every interface without a dependency, so this
    # contributes the primary one (Linux above still adds all).
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(('8.8.8.8', 80))
        ip_addrs.add(s.getsockname()[0])
    except OSError:
        pass
    finally:
        s.close()
    for entry in filter(None, (h.strip() for h in args.cert_host.split(','))):
        (ip_addrs if re.fullmatch(r'\d+\.\d+\.\d+\.\d+', entry) else dns_names).add(entry)
    san = ",".join([f"DNS:{n}" for n in sorted(dns_names)] + [f"IP:{ip}" for ip in sorted(ip_addrs)])
    print(f"  Certificate SAN: {san}")

    # Persistent local development CA. Install devCA.pem on each test device ONCE
    # (iPad: get the file onto it, then Settings > General > VPN & Device Management
    # to install the profile, and Settings > General > About > Certificate Trust
    # Settings to enable full trust). The leaf below is signed by it, so you can
    # re-run --cert any time (new IP, new --cert-host) WITHOUT re-touching the device.
    def run_openssl(args):
        # An argument list, not a shell string: os.system would go through
        # cmd.exe on Windows (and /bin/sh elsewhere), each with its own quoting
        # rules; a list reaches openssl unchanged on every OS. A non-zero exit
        # stops the build instead of passing silently.
        result = subprocess.run(['openssl'] + args)
        if result.returncode != 0:
            sys.exit(f"Fatal error: openssl {args[0]} failed (exit {result.returncode}); see its output above.")

    if not (os.path.exists('devCA.pem') and os.path.exists('devCA-key.pem')):
        print("  Creating local dev CA -> devCA.pem  (install this on your test devices)")
        run_openssl(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '3650', '-sha256',
                     '-keyout', 'devCA-key.pem', '-out', 'devCA.pem',
                     '-subj', '/CN=Podium Dev CA',
                     '-addext', 'basicConstraints=critical,CA:true',
                     '-addext', 'keyUsage=critical,keyCertSign,cRLSign'])

    # Leaf cert, signed by the CA. iOS Safari rejects TLS server certs valid for
    # more than 398 days, so keep it short.
    with open('cert.ext', 'w', encoding="utf-8") as f:
        f.write(f"subjectAltName={san}\n"
                "basicConstraints=critical,CA:false\n"
                "keyUsage=critical,digitalSignature,keyEncipherment\n"
                "extendedKeyUsage=serverAuth\n")
    run_openssl(['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'key.pem', '-out', 'cert.csr',
                 '-subj', '/CN=Podium Dev Server'])
    run_openssl(['x509', '-req', '-in', 'cert.csr', '-CA', 'devCA.pem', '-CAkey', 'devCA-key.pem',
                 '-CAcreateserial', '-days', '397', '-sha256', '-out', 'cert.pem', '-extfile', 'cert.ext'])
    for tmp in ('cert.csr', 'cert.ext'):
        if os.path.exists(tmp): os.remove(tmp)
    print("  Wrote cert.pem + key.pem (leaf signed by devCA.pem).")

if args.guide:
    #####################################################
    #                                                   #
    #  (Re)build Guidebook keyword index                #
    #                                                   #
    #####################################################

    import re as _re

    GUIDEBOOK_PATH = 'doc/Guidebook.html'
    INDEX_BEGIN = '<!-- BEGIN KEYWORD INDEX -->'
    INDEX_END = '<!-- END KEYWORD INDEX -->'

    # Curated keywords: body-text terms not found in headings.
    # Maps keyword -> list of anchor IDs.
    CURATED_KEYWORDS = {
        "Analysis": ["howto-study"],
        "Annotations": ["ink", "quick-start"],
        "Aspect ratio": ["ink-edit"],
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
    }

    with open(GUIDEBOOK_PATH, 'r', encoding='utf-8') as f:
        guide_html = f.read()

    # Extract headings in order of appearance -> (anchor_id, section_label, heading_text)
    headings = []
    current_chapter_label = 'Ch.1'
    current_section_label = 'Ch.1'

    pattern = (
        r'<section\s+id="([^"]+)"[^>]*>\s*<h2>(.+?)</h2>|'
        r'<h3\s+id="([^"]+)">(?:(\d+\.\d+)\s+)?(?:.+?:\s+)?(.+?)</h3>|'
        r'<h4\s+id="([^"]+)">(.+?)</h4>'
    )

    for m in _re.finditer(pattern, guide_html):
        if m.group(1) is not None:
            # h2 / section
            aid, text = m.group(1), m.group(2)
            # Remove HTML tags to parse chapter name correctly
            clean_text = _re.sub(r'<[^>]+>', '', text).strip()
            # A chapter is labelled by its number ("Ch.3"); an unnumbered section, such as the Overture
            # or Credits, by its own heading
            ch = _re.match(r'Chapter (\d+)', clean_text)
            label = f'Ch.{ch.group(1)}' if ch else clean_text
            current_chapter_label = label
            current_section_label = label
            headings.append((aid, label, clean_text))
        elif m.group(3) is not None:
            # h3
            aid, label, text = m.group(3), m.group(4) or current_chapter_label, m.group(5) # (unnumbered: its chapter's)
            # Keep raw text (with HTML/SVG) to preserve icons
            current_section_label = label
            headings.append((aid, label, text))
        elif m.group(6) is not None:
            # h4
            aid, text = m.group(6), _re.sub(r'\s*\([^)]*\)$', '', m.group(7)) # "Grip (center circle)" -> "Grip"
            headings.append((aid, current_section_label, text))

    section_labels = {h[0]: h[1] for h in headings}

    # Auto-extract index terms from headings
    heading_terms = {}
    for aid, label, text in headings:
        if text in ('Overture', 'Quick Start', 'About the Author'):
            continue
        if text.startswith('Chapter '):
            parts = text.split(': ', 1)
            if len(parts) == 2:
                heading_terms.setdefault(parts[1], set()).add(aid)
            continue
        if text.startswith('Recommended '):
            continue
        # Separate trailing SVG icons before splitting comma-separated terms ("A, B, and C")
        svgs = _re.findall(r'<svg\b[^>]*>.*?</svg>', text)
        plain = _re.sub(r'<svg\b[^>]*>.*?</svg>', '', text).strip()
        subs = [_re.sub(r'^and ', '', t.strip()) for t in plain.split(',')]
        subs = [s for s in subs if len(s) >= 2]
        def with_margin(svg, first):
            svg = _re.sub(r'\s*style="margin-left:0\.3em"', '', svg)
            return svg.replace('class="gb-icon"', 'class="gb-icon" style="margin-left:0.3em"', 1) if first else svg
        for i, sub in enumerate(subs):
            if svgs and len(svgs) == len(subs):
                term = sub + with_margin(svgs[i], True)
            elif svgs and len(subs) == 1:
                term = sub + ''.join(with_margin(s, j == 0) for j, s in enumerate(svgs))
            else:
                term = sub
            heading_terms.setdefault(term, set()).add(aid)

    def strip_html(t):
        return _re.sub(r'<[^>]+>', '', t).strip()

    # Merge heading terms with curated keywords, normalizing by plain text lowercase
    entries = {}
    for term, anchors in heading_terms.items():
        norm_key = strip_html(term).lower()
        if norm_key in entries:
            entries[norm_key][1].update(anchors)
            if '<svg' in term:
                existing = entries[norm_key][0]
                for s in _re.findall(r'<svg\b[^>]*>.*?</svg>', term):
                    s_bare = _re.sub(r'\s*style="margin-left:0\.3em"', '', s)
                    if s_bare not in _re.sub(r'\s*style="margin-left:0\.3em"', '', existing):
                        if '<svg' not in existing:
                            s_bare = s_bare.replace('class="gb-icon"', 'class="gb-icon" style="margin-left:0.3em"', 1)
                        existing += s_bare
                entries[norm_key][0] = existing
        else:
            entries[norm_key] = [term, set(anchors)]

    for term, anchors in CURATED_KEYWORDS.items():
        norm_key = strip_html(term).lower()
        if norm_key in entries:
            entries[norm_key][1].update(anchors)
            if '<' in term:
                entries[norm_key][0] = term
        else:
            entries[norm_key] = [term, set(anchors)]

    # Reconstruct the final entries dictionary
    final_entries = {item[0]: item[1] for item in entries.values()}

    # Validate anchor references
    all_ids = set(_re.findall(r'id="([^"]+)"', guide_html))
    for term, anchors in final_entries.items():
        for anchor in anchors:
            if anchor not in all_ids:
                print(f'  WARNING: index keyword "{term}" references missing anchor #{anchor}', file=sys.stderr)

    # Generate index HTML
    sorted_terms = sorted(final_entries.keys(), key=lambda t: strip_html(t).lower())
    groups = {}
    for term in sorted_terms:
        first_letter = strip_html(term)[0].upper()
        groups.setdefault(first_letter, []).append(term)

    lines = [INDEX_BEGIN, '<nav id="keyword-index">', '    <style>',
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
        '    </style>', '    <h2>Index</h2>']

    for letter in sorted(groups.keys()):
        lines.append(f'    <div class="idx-letter">{letter}</div>')
        lines.append('    <dl>')
        for term in groups[letter]:
            sorted_anchors = sorted(final_entries[term], key=lambda a: section_labels.get(a, a))
            refs = ', '.join(f'<a href="#{a}">{section_labels.get(a, a)}</a>' for a in sorted_anchors)
            lines.append(f'        <dt>{term}</dt><dd> &mdash; {refs}</dd>')
        lines.append('    </dl>')

    lines.extend(['    <a href="#toc" class="back-to-toc">&uarr; Back to Table of Contents</a>',
                  '</nav>', INDEX_END])
    index_html = '\n'.join(lines)

    # Add Index entry to TOC if not present
    toc_end = guide_html.index('</nav>')
    if '#keyword-index' not in guide_html[:toc_end]: # (as its last entry)
        ul_end = guide_html.rindex('</ul>', 0, toc_end)
        guide_html = guide_html[:ul_end] + '    <li><a href="#keyword-index">Index</a></li>\n    ' + guide_html[ul_end:]

    # Insert or replace index (idempotent)
    if INDEX_BEGIN in guide_html:
        before = guide_html[:guide_html.index(INDEX_BEGIN)]
        after = guide_html[guide_html.index(INDEX_END) + len(INDEX_END):]
        guide_html = before + index_html + after
    else:
        guide_html = guide_html.replace('</body>', '\n' + index_html + '\n\n</body>')

    with open(GUIDEBOOK_PATH, 'w', encoding='utf-8') as f:
        f.write(guide_html)

    if args.verbose: print(f'-- Guidebook index (re)built: {len(entries)} entries')

