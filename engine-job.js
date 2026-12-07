'use strict';
const fs = require('node:fs');
const path = require('node:path');
const engine = require('./engine');

async function run(input) {
    if (input.action === 'fonts') return {success: true, fonts: engine.getSupportedFonts(), aliases: engine.getFontAliases()};
    const {config, participants, action} = input;
    if (!config || !Array.isArray(participants)) throw new Error('Brak konfiguracji lub uczestników');
    if (action === 'preview') {
        if (participants.length !== 1) throw new Error('Wymagany jeden uczestnik');
        const canvas = await engine.renderSingleCard(config, participants[0]);
        return {success: true, base64: canvas.toBuffer('image/png').toString('base64')};
    }
    if (!['all', 'png', 'pdf', 'single'].includes(action)) throw new Error('Nieznana akcja');
    if (action === 'single' && participants.length !== 1) throw new Error('Wymagany jeden uczestnik');
    const exportsDir = path.resolve(input.exportsDir || path.join(__dirname, 'data/exports'));
    fs.mkdirSync(exportsDir, {recursive: true});
    const dir = fs.mkdtempSync(path.join(exportsDir, 'job-'));
    const url = file => `/data/exports/${path.basename(dir)}/${encodeURIComponent(path.basename(file))}`;
    try {
        const hasVisible = participants.some(p => p && typeof p === 'object' && !Array.isArray(p) && !p.hidden);
        const blanks = Number(config.printSettings?.blanks) || 0;
        const pngs = action !== 'pdf' && (hasVisible || action !== 'all' || blanks <= 0)
            ? await engine.generateAllPNGs(config, participants, dir)
            : [];
        const pdf = ['all', 'pdf'].includes(action) ? await engine.generateA4PDF(config, participants, path.join(dir, 'identyfikatory_A4.pdf'), dir) : null;
        return {success: true, files: pngs.map(p => ({id: p.id, file: p.file, url: url(p.path || p.file)})), ...(pdf ? {pdfUrl: url(pdf.path || path.join(dir, 'identyfikatory_A4.pdf')), pages: pdf.pages, pdfSize: pdf.size} : {})};
    } catch (e) {
        fs.rmSync(dir, {recursive: true, force: true});
        throw e;
    }
}
if (require.main === module) {
    let input = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', chunk => {input += chunk;});
    process.stdin.on('end', async () => {
        try { process.stdout.write(JSON.stringify(await run(JSON.parse(input)))); }
        catch (e) { process.stderr.write(e.message); process.exitCode = 1; }
    });
}

module.exports = {run};
