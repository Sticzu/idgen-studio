'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const url = require('node:url');
const zlib = require('node:zlib');
const engine = require('./engine');
const { run } = require('./engine-job');

const BASE_DIR = __dirname;

function dataDir() {
    return process.env.IDGEN_DATA_DIR || path.join(BASE_DIR, 'data');
}

function readJsonFile(filePath) {
    if (!fs.existsSync(filePath)) {
        throw new Error('Plik nie istnieje: ' + path.basename(filePath));
    }
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function normalizeParticipant(p) {
    const photo = p.cutie_mark_image_path ?? p.photo_path ?? p.new_photo_name ?? '';
    const norm = { ...p };
    norm.cutie_mark_image_path = photo;
    if (norm.cutie_mark_image_path &&
        !norm.cutie_mark_image_path.startsWith('uploads/') &&
        !norm.cutie_mark_image_path.startsWith('data/templates/') &&
        !norm.cutie_mark_image_path.startsWith('/data/templates/')) {
        norm.cutie_mark_image_path = 'uploads/' + path.basename(norm.cutie_mark_image_path);
    }
    if (!norm.cutie_mark_image_path && p.id !== '_blank' && !p.isBlankTemplate) {
        const fallback = path.join(dataDir(), 'templates', 'blank_pony.png');
        if (fs.existsSync(fallback)) {
            norm.cutie_mark_image_path = 'data/templates/blank_pony.png';
        }
    }
    norm.nick = norm.nick ?? norm.fullname ?? '';
    norm.vip = norm.vip ?? 'Nie';
    return norm;
}

const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.ttf': 'font/ttf',
    '.otf': 'font/otf',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.pdf': 'application/pdf',
    '.zip': 'application/zip'
};

function serveStatic(req, res, targetPath) {
    const fullPath = path.resolve(targetPath);
    if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('404 Nie znaleziono pliku');
        return;
    }
    const ext = path.extname(fullPath).toLowerCase();
    const mime = MIME_TYPES[ext] || 'application/octet-stream';
    res.writeHead(200, {
        'Content-Type': mime,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff'
    });
    fs.createReadStream(fullPath).pipe(res);
}

function readBody(req) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let len = 0;
        req.on('data', chunk => {
            chunks.push(chunk);
            len += chunk.length;
            if (len > 32 * 1024 * 1024) {
                req.destroy();
                reject(new Error('Payload too large'));
            }
        });
        req.on('end', () => resolve(Buffer.concat(chunks)));
        req.on('error', reject);
    });
}

// Prosty standardowy kreator ZIP w czystym Node.js bez zewnętrznych bibliotek
function createZip(entries) {
    const fileRecords = [];
    let offset = 0;
    const parts = [];

    for (const entry of entries) {
        const nameBuf = Buffer.from(entry.name, 'utf8');
        const uncompressedData = entry.data;
        const compressedData = zlib.deflateRawSync(uncompressedData);
        
        let crc = 0;
        // Oblicz prosty CRC32 za pomocą crc32 loop
        const crcTable = [];
        for (let n = 0; n < 256; n++) {
            let c = n;
            for (let k = 0; k < 8; k++) c = ((c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1));
            crcTable[n] = c;
        }
        let c = 0xFFFFFFFF;
        for (let i = 0; i < uncompressedData.length; i++) {
            c = crcTable[(c ^ uncompressedData[i]) & 0xFF] ^ (c >>> 8);
        }
        crc = (c ^ 0xFFFFFFFF) >>> 0;

        const header = Buffer.alloc(30);
        header.writeUInt32LE(0x04034b50, 0); // local file header signature
        header.writeUInt16LE(20, 4); // version needed to extract
        header.writeUInt16LE(0, 6); // general purpose bit flag
        header.writeUInt16LE(8, 8); // compression method (deflate)
        header.writeUInt16LE(0, 10); // file last mod time
        header.writeUInt16LE(0, 12); // file last mod date
        header.writeUInt32LE(crc, 14); // crc-32
        header.writeUInt32LE(compressedData.length, 18); // compressed size
        header.writeUInt32LE(uncompressedData.length, 22); // uncompressed size
        header.writeUInt16LE(nameBuf.length, 26); // file name length
        header.writeUInt16LE(0, 28); // extra field length

        parts.push(header, nameBuf, compressedData);

        fileRecords.push({
            nameBuf,
            crc,
            compressedSize: compressedData.length,
            uncompressedSize: uncompressedData.length,
            offset
        });

        offset += header.length + nameBuf.length + compressedData.length;
    }

    const centralDirOffset = offset;
    let centralDirSize = 0;

    for (const record of fileRecords) {
        const cdir = Buffer.alloc(46);
        cdir.writeUInt32LE(0x02014b50, 0); // central file header signature
        cdir.writeUInt16LE(20, 4); // version made by
        cdir.writeUInt16LE(20, 6); // version needed
        cdir.writeUInt16LE(0, 8); // flag
        cdir.writeUInt16LE(8, 10); // compression method
        cdir.writeUInt16LE(0, 12); // time
        cdir.writeUInt16LE(0, 14); // date
        cdir.writeUInt32LE(record.crc, 16);
        cdir.writeUInt32LE(record.compressedSize, 20);
        cdir.writeUInt32LE(record.uncompressedSize, 24);
        cdir.writeUInt16LE(record.nameBuf.length, 28);
        cdir.writeUInt16LE(0, 30); // extra len
        cdir.writeUInt16LE(0, 32); // comment len
        cdir.writeUInt16LE(0, 34); // disk start
        cdir.writeUInt16LE(0, 36); // internal attr
        cdir.writeUInt32LE(0, 38); // external attr
        cdir.writeUInt32LE(record.offset, 42); // relative offset

        parts.push(cdir, record.nameBuf);
        centralDirSize += cdir.length + record.nameBuf.length;
    }

    const endRecord = Buffer.alloc(22);
    endRecord.writeUInt32LE(0x06054b50, 0); // end of central dir signature
    endRecord.writeUInt16LE(0, 4); // disk number
    endRecord.writeUInt16LE(0, 6); // start disk
    endRecord.writeUInt16LE(fileRecords.length, 8); // total records on disk
    endRecord.writeUInt16LE(fileRecords.length, 10); // total records
    endRecord.writeUInt32LE(centralDirSize, 12); // size of central dir
    endRecord.writeUInt32LE(centralDirOffset, 16); // offset of central dir
    endRecord.writeUInt16LE(0, 20); // comment len

    parts.push(endRecord);
    return Buffer.concat(parts);
}

// Prosty parser multipart/form-data
function parseMultipart(buffer, boundary) {
    const boundaryBuf = Buffer.from('--' + boundary);
    const parts = [];
    let start = buffer.indexOf(boundaryBuf);
    while (start !== -1) {
        start += boundaryBuf.length;
        if (buffer[start] === 45 && buffer[start + 1] === 45) break; // -- oznacza koniec
        if (buffer[start] === 13 && buffer[start + 1] === 10) start += 2; // \r\n
        const next = buffer.indexOf(boundaryBuf, start);
        if (next === -1) break;
        const partData = buffer.subarray(start, next - 2); // usuń trailing \r\n
        const headerEnd = partData.indexOf(Buffer.from('\r\n\r\n'));
        if (headerEnd !== -1) {
            const headerStr = partData.subarray(0, headerEnd).toString('utf8');
            const body = partData.subarray(headerEnd + 4);
            const dispositionMatch = headerStr.match(/Content-Disposition:\s*form-data;\s*name="([^"]+)"(?:;\s*filename="([^"]+)")?/i);
            if (dispositionMatch) {
                parts.push({
                    name: dispositionMatch[1],
                    filename: dispositionMatch[2],
                    data: body
                });
            }
        }
        start = next;
    }
    return parts;
}

function createRequestHandler() {
    return async function handleRequest(req, res) {
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

        if (req.method === 'OPTIONS') {
            res.writeHead(200);
            res.end();
            return;
        }

        const parsedUrl = new URL(req.url, 'http://127.0.0.1');
        let pathname = decodeURIComponent(parsedUrl.pathname || '/');

        // Normalizacja prefiksu /idgen
        if (pathname === '/idgen') {
            res.writeHead(302, { Location: '/' });
            res.end();
            return;
        }
        if (pathname.startsWith('/idgen/')) {
            pathname = pathname.slice(6);
        }

        // Zabezpieczenie przed path traversal
        if (pathname.includes('\0') || /(?:^|\/)\.\.?(?:\/|$)/.test(pathname)) {
            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('404 Nie znaleziono');
            return;
        }

        // 1. Widok główny edytora
        if (pathname === '/' || pathname === '/index.html' || pathname === '/index.php') {
            serveStatic(req, res, path.join(BASE_DIR, 'index_modern.html'));
            return;
        }

        // 2. Widok edytora arkusza A4
        if (pathname === '/print-a4.html' || pathname === '/print-a4.php') {
            serveStatic(req, res, path.join(BASE_DIR, 'print-a4.html'));
            return;
        }

        // 3. API - api/config
        if (pathname === '/api/config' || pathname === '/api/config.php') {
            const configPath = path.join(dataDir(), 'config.json');
            const databasePath = path.join(dataDir(), 'database.json');

            if (req.method === 'GET') {
                try {
                    const cfg = readJsonFile(configPath);
                    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                    res.end(JSON.stringify(cfg));
                } catch (e) {
                    res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
                    res.end(JSON.stringify({ success: false, error: e.message }));
                }
                return;
            }

            if (req.method === 'POST') {
                try {
                    const raw = await readBody(req);
                    const body = JSON.parse(raw.toString('utf8'));
                    if (body.action !== 'save' || !body.config) {
                        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
                        res.end(JSON.stringify({ success: false, error: 'Nieprawidłowe żądanie zapisu' }));
                        return;
                    }

                    // Zapis konfiguracji
                    fs.mkdirSync(dataDir(), { recursive: true });
                    fs.writeFileSync(configPath, JSON.stringify(body.config, null, 2), 'utf8');

                    // Aktualizacja uczestników jeśli przesłano
                    if (Array.isArray(body.participants) && fs.existsSync(databasePath)) {
                        const existing = readJsonFile(databasePath);
                        const updates = new Map(body.participants.map(p => [String(p.id), p]));
                        for (let p of existing) {
                            if (updates.has(String(p.id))) {
                                const upd = updates.get(String(p.id));
                                p.nick = upd.nick ?? p.nick;
                                p.vip = upd.vip ?? p.vip;
                            }
                        }
                        fs.writeFileSync(databasePath, JSON.stringify(existing, null, 2), 'utf8');
                    }

                    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                    res.end(JSON.stringify({ success: true }));
                } catch (e) {
                    res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
                    res.end(JSON.stringify({ success: false, error: e.message }));
                }
                return;
            }

            res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ success: false, error: 'Metoda niedozwolona' }));
            return;
        }

        // 4. API - api/participants
        if (pathname === '/api/participants' || pathname === '/api/participants.php') {
            if (req.method !== 'GET') {
                res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ success: false, error: 'Metoda niedozwolona' }));
                return;
            }
            try {
                const db = readJsonFile(path.join(dataDir(), 'database.json'));
                const visible = db.filter(p => !p.hidden).map(normalizeParticipant);
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ success: true, participants: visible }));
            } catch (e) {
                res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ success: false, error: e.message }));
            }
            return;
        }

        // 5. API - api/fonts
        if (pathname === '/api/fonts' || pathname === '/api/fonts.php') {
            try {
                const fonts = engine.getSupportedFonts();
                const aliases = engine.getFontAliases();
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ success: true, fonts, aliases }));
            } catch (e) {
                res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ success: false, error: e.message }));
            }
            return;
        }

        // 6. API - api/preview
        if (pathname === '/api/preview' || pathname === '/api/preview.php') {
            if (req.method !== 'POST') {
                res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ success: false, error: 'Metoda niedozwolona' }));
                return;
            }
            try {
                const raw = await readBody(req);
                const body = JSON.parse(raw.toString('utf8'));
                if (!body.config || !body.participant) {
                    res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
                    res.end(JSON.stringify({ success: false, error: 'Brak konfiguracji lub uczestnika' }));
                    return;
                }
                const canvas = await engine.renderSingleCard(body.config, body.participant);
                const pngBuffer = canvas.toBuffer('image/png');
                res.writeHead(200, {
                    'Content-Type': 'image/png',
                    'Content-Length': pngBuffer.length,
                    'Cache-Control': 'no-store'
                });
                res.end(pngBuffer);
            } catch (e) {
                res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ success: false, error: e.message }));
            }
            return;
        }

        // 7. API - api/render-js
        if (pathname === '/api/render-js' || pathname === '/api/render-js.php') {
            if (req.method !== 'POST') {
                res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ success: false, error: 'Metoda niedozwolona' }));
                return;
            }
            try {
                const action = parsedUrl.searchParams.get('action') || 'all';
                const raw = await readBody(req);
                const body = JSON.parse(raw.toString('utf8'));
                const exportsDir = path.join(dataDir(), 'exports');
                const result = await run({
                    action,
                    config: body.config,
                    participants: body.participants,
                    exportsDir
                });
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify(result));
            } catch (e) {
                res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ success: false, error: e.message }));
            }
            return;
        }

        // 8. API - api/download
        if (pathname === '/api/download' || pathname === '/api/download.php') {
            const action = parsedUrl.searchParams.get('action') || '';
            const exportsDir = path.join(dataDir(), 'exports');

            if (action === 'a4pdf') {
                try {
                    const cfg = readJsonFile(path.join(dataDir(), 'config.json'));
                    const db = readJsonFile(path.join(dataDir(), 'database.json'));
                    const visible = db.filter(p => !p.hidden).map(normalizeParticipant);
                    const targetPdf = path.join(exportsDir, 'identyfikatory_A4.pdf');
                    if (fs.existsSync(targetPdf)) fs.unlinkSync(targetPdf);
                    await engine.generateA4PDF(cfg, visible, targetPdf, exportsDir);
                    serveStatic(req, res, targetPdf);
                } catch (e) {
                    res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
                    res.end(JSON.stringify({ success: false, error: e.message }));
                }
                return;
            }

            if (action === 'zip') {
                try {
                    const cfg = readJsonFile(path.join(dataDir(), 'config.json'));
                    const db = readJsonFile(path.join(dataDir(), 'database.json'));
                    const visible = db.filter(p => !p.hidden).map(normalizeParticipant);
                    fs.mkdirSync(exportsDir, { recursive: true });
                    const tempDir = fs.mkdtempSync(path.join(exportsDir, 'zip-job-'));
                    const pngs = await engine.generateAllPNGs(cfg, visible, tempDir);
                    const entries = pngs.map(p => ({
                        name: p.file,
                        data: fs.readFileSync(p.path)
                    }));
                    fs.rmSync(tempDir, { recursive: true, force: true });
                    const zipBuffer = createZip(entries);
                    res.writeHead(200, {
                        'Content-Type': 'application/zip',
                        'Content-Disposition': 'attachment; filename="identyfikatory.zip"',
                        'Content-Length': zipBuffer.length
                    });
                    res.end(zipBuffer);
                } catch (e) {
                    res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
                    res.end(JSON.stringify({ success: false, error: e.message }));
                }
                return;
            }

            res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ success: false, error: 'Nieznana akcja download' }));
            return;
        }

        // 9. API - api/upload
        if (pathname === '/api/upload' || pathname === '/api/upload.php') {
            if (req.method !== 'POST') {
                res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ success: false, error: 'Metoda niedozwolona' }));
                return;
            }
            try {
                const ctype = req.headers['content-type'] || '';
                const match = ctype.match(/boundary=([^\s;]+)/i);
                if (!match) throw new Error('Brak nagłówka multipart boundary');
                const raw = await readBody(req);
                const parts = parseMultipart(raw, match[1]);
                const filePart = parts.find(p => p.filename && p.data && p.data.length > 0);
                if (!filePart) throw new Error('Brak pliku w żądaniu');

                const tplDir = path.join(dataDir(), 'templates');
                fs.mkdirSync(tplDir, { recursive: true });
                const ext = path.extname(filePart.filename) || '.png';
                const filename = 'template_' + Date.now() + ext;
                const dest = path.join(tplDir, filename);
                fs.writeFileSync(dest, filePart.data);

                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({
                    success: true,
                    path: '/data/templates/' + filename
                }));
            } catch (e) {
                res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ success: false, error: e.message }));
            }
            return;
        }

        // 10. Pliki statyczne
        const staticPrefixes = [
            { prefix: '/fonts/', dir: path.join(BASE_DIR, 'fonts') },
            { prefix: '/uploads/', dir: path.join(BASE_DIR, 'uploads') },
            { prefix: '/js/', dir: path.join(BASE_DIR, 'js') },
            { prefix: '/css/', dir: path.join(BASE_DIR, 'css') },
            { prefix: '/img/', dir: path.join(BASE_DIR, 'img') },
            { prefix: '/data/templates/', dir: path.join(dataDir(), 'templates') },
            { prefix: '/data/exports/', dir: path.join(dataDir(), 'exports') }
        ];

        for (const s of staticPrefixes) {
            if (pathname.startsWith(s.prefix)) {
                const rel = pathname.slice(s.prefix.length);
                const target = path.join(s.dir, rel);
                serveStatic(req, res, target);
                return;
            }
        }

        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('404 Nie znaleziono: ' + pathname);
    };
}

function startServer(port = 8085, host = '0.0.0.0') {
    return new Promise((resolve, reject) => {
        const handler = createRequestHandler();
        const server = http.createServer(handler);
        server.on('error', reject);
        server.listen(port, host, () => {
            const actualPort = server.address().port;
            console.log(`[IDGen Server] Uruchomiono serwer Node.js na http://${host}:${actualPort}`);
            resolve({ server, port: actualPort });
        });
    });
}

if (require.main === module) {
    const port = parseInt(process.env.PORT || process.env.IDGEN_PORT || '8085', 10);
    startServer(port).catch(err => {
        console.error('Błąd startu serwera:', err);
        process.exit(1);
    });
}

module.exports = { startServer, createRequestHandler };
