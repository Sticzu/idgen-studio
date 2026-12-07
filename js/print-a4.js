'use strict';

/**
 * Wizualny Edytor Arkusza A4 — IDGen Studio
 * Fizyczne arkusze stron A4, siatka milimetrowa, znaczniki cięcia i deterministyczny silnik eksportu PDF/PNG.
 */
class PrintA4Generator {
    constructor() {
        this.A4_WIDTH_MM = 210;
        this.A4_HEIGHT_MM = 297;

        this.fields = {
            orientation: 'orientationSelect',
            bleed: 'bleedInput',
            margin: 'marginInput',
            gap: 'gapInput',
            showCropMarks: 'showCropMarks',
            blanks: 'blanksInput'
        };

        this.config = null;
        this.participants = [];
        this.pdfUrl = null;
        this.busy = false;
        this.blankImagePath = '';

        // Elementy DOM
        this.pagesContainer = document.getElementById('pagesContainer');
        this.loadingOverlay = document.getElementById('loadingOverlay');
        this.loadingText = document.getElementById('loadingText');
        this.loadingDetails = document.getElementById('loadingDetails');
        this.loadingProgressFill = document.getElementById('loadingProgressFill');
        this.sourceInfo = document.getElementById('sourceInfo');
        this.statusInfo = document.getElementById('statusInfo');

        this.statIdsPerPage = document.getElementById('statIdsPerPage');
        this.statPages = document.getElementById('statPages');
        this.statLayout = document.getElementById('statLayout');

        this.bindEvents();
        this.setBusy(true);
        if (this.loadingText) this.loadingText.textContent = 'Ładowanie arkusza A4...';
        if (this.loadingDetails) this.loadingDetails.textContent = 'Pobieranie konfiguracji kart i bazy uczestników';
        if (this.loadingProgressFill) this.loadingProgressFill.style.width = '20%';
        this.init();
    }

    bindEvents() {
        document.getElementById('regenerateBtn').onclick = () => this.generate();
        document.getElementById('autoOptimizeBtn').onclick = () => this.autoOptimize();
        document.getElementById('btnEnginePdf').onclick = async () => {
            if (this.busy) {
                if (this.statusInfo) this.statusInfo.textContent = 'Trwa generowanie arkusza A4...';
                return;
            }
            if (!this.pdfUrl) {
                await this.generate();
            }
            if (this.pdfUrl) {
                this.download(this.pdfUrl, 'identyfikatory_A4.pdf');
            }
        };
        document.getElementById('downloadSingleBtn').onclick = () => this.downloadSingle();
        document.getElementById('printBtn').onclick = () => {
            this.updatePrintStyles();
            window.print();
        };

        document.getElementById('backToEditor').onclick = event => {
            if (window.opener && !window.opener.closed) {
                event.preventDefault();
                window.opener.focus();
                window.close();
            }
        };

        for (const id of Object.values(this.fields)) {
            document.getElementById(id).addEventListener('change', () => this.generate());
        }

        const blankSelect = document.getElementById('blankImageSelect');
        const blankUploadBtn = document.getElementById('blankImageUploadBtn');
        const blankFileInput = document.getElementById('blankImageFileInput');
        if (blankSelect && blankFileInput) {
            blankSelect.addEventListener('change', () => {
                if (blankSelect.value === '__custom__') {
                    blankSelect.value = this.blankImagePath || '';
                    blankFileInput.click();
                    return;
                }
                this.setBlankImageSelection(blankSelect.value);
                this.generate();
            });
            if (blankUploadBtn) {
                blankUploadBtn.onclick = () => blankFileInput.click();
            }
            blankFileInput.addEventListener('change', async () => {
                const file = blankFileInput.files?.[0];
                blankFileInput.value = '';
                if (!file) return;
                await this.uploadBlankImage(file);
            });
        }
    }

    setBlankImageSelection(path) {
        const clean = typeof path === 'string' ? path.trim() : '';
        this.blankImagePath = clean;
        const select = document.getElementById('blankImageSelect');
        const uploadBtn = document.getElementById('blankImageUploadBtn');
        if (!select) return;

        if (clean && clean !== 'data/templates/blank_pony.png') {
            let customOpt = select.querySelector('option[data-custom="1"]');
            if (!customOpt) {
                customOpt = document.createElement('option');
                customOpt.dataset.custom = '1';
                const triggerOpt = select.querySelector('option[value="__custom__"]');
                select.insertBefore(customOpt, triggerOpt || null);
            }
            const label = clean.split('/').pop() || clean;
            customOpt.value = clean;
            customOpt.textContent = `Własny: ${label}`;
        }
        select.value = clean;
        if (uploadBtn) {
            uploadBtn.style.display = (clean && clean !== 'data/templates/blank_pony.png') ? 'inline-flex' : 'none';
        }
    }

    async uploadBlankImage(file) {
        if (this.busy) return;
        this.setBusy(true);
        try {
            const formData = new FormData();
            formData.append('file', file);
            const data = await this.json('api/upload.php', { method: 'POST', body: formData });
            if (!data.path) throw new Error('Serwer nie zwrócił ścieżki obrazka.');
            this.setBlankImageSelection(data.path);
            this.setBusy(false);
            await this.generate();
        } catch (error) {
            this.setBusy(false);
            this.error(error);
        }
    }

    download(url, filename) {
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
    }

    readEditor() {
        try {
            if (window.opener && !window.opener.closed && window.opener.location.origin === location.origin) {
                const editor = window.opener.idgenStudio;
                if (editor?.ready) return editor.state;
            }
        } catch (error) {
            if (error.name !== 'SecurityError') console.warn(error);
        }
        return null;
    }

    refreshFromEditor() {
        const state = this.readEditor();
        if (!state) return false;
        const payload = state.payload();
        this.config = payload.config;
        this.participants = payload.participants;
        if (this.sourceInfo) {
            this.sourceInfo.textContent = '🟢 Zsynchronizowano z aktywnym oknem edytora (w tym bieżące, niezapisane zmiany).';
        }
        return true;
    }

    populateParticipants() {
        const select = document.getElementById('participantSelect');
        if (!select) return;
        const selected = select.value || String(this.readEditor()?.participant?.id ?? '');
        select.replaceChildren();
        for (const participant of this.participants.filter(p => !p.hidden)) {
            const option = document.createElement('option');
            option.value = String(participant.id);
            option.textContent = participant.nick || 'Bez nicku';
            select.appendChild(option);
        }
        if ([...select.options].some(option => option.value === selected)) select.value = selected;
    }

    async json(url, options) {
        const response = await fetch(url, options);
        const data = await response.json();
        if (!response.ok || data.success === false) throw new Error(data.error || `HTTP ${response.status}`);
        return data;
    }

    async init() {
        try {
            if (!this.refreshFromEditor()) {
                const [config, data] = await Promise.all([
                    this.json('api/config.php?action=get'),
                    this.json('api/participants.php?action=load')
                ]);
                this.config = config;
                this.participants = data.participants || [];
                if (this.sourceInfo) {
                    this.sourceInfo.textContent = '🔵 Wczytano dane zapisane w projekcie (z bazy database.json).';
                }
            }
            this.populateParticipants();

            const settings = {
                orientation: 'portrait', margin: 5, gap: 2, bleed: 0,
                showCropMarks: true, blanks: 0, blankImage: '', ...this.config.printSettings
            };

            for (const [key, id] of Object.entries(this.fields)) {
                const input = document.getElementById(id);
                if (input.type === 'checkbox') input.checked = settings[key];
                else input.value = settings[key];
            }
            this.setBlankImageSelection(settings.blankImage || '');

            this.setBusy(false);
            await this.generate();
        } catch (error) {
            this.setBusy(false);
            this.error(error);
        }
    }

    readSettings() {
        const settings = { ...(this.config?.printSettings || {}) };
        for (const [key, id] of Object.entries(this.fields)) {
            const input = document.getElementById(id);
            if (!input.checkValidity()) throw new Error(`Nieprawidłowe ustawienie: ${key}`);
            settings[key] = input.type === 'checkbox' ? input.checked :
                input.tagName === 'SELECT' ? input.value : Number(input.value);
        }
        settings.blankImage = this.blankImagePath || '';
        return settings;
    }

    setBusy(busy) {
        this.busy = busy;
        for (const id of [...Object.values(this.fields), 'blankImageSelect', 'blankImageUploadBtn', 'regenerateBtn', 'autoOptimizeBtn']) {
            const el = document.getElementById(id);
            if (el) el.disabled = busy || !this.config;
        }
        for (const id of ['btnEnginePdf', 'printBtn']) {
            const el = document.getElementById(id);
            if (el) el.disabled = busy || !this.pdfUrl;
        }
        const noParticipants = !this.participants.some(participant => !participant.hidden);
        const pSel = document.getElementById('participantSelect');
        const dlBtn = document.getElementById('downloadSingleBtn');
        if (pSel) pSel.disabled = busy || noParticipants;
        if (dlBtn) dlBtn.disabled = busy || noParticipants;

        if (this.loadingOverlay) {
            this.loadingOverlay.classList.toggle('hidden', !busy);
        }
    }

    error(error) {
        if (this.statusInfo) {
            this.statusInfo.textContent = `Błąd: ${error.message}`;
            this.statusInfo.style.color = '#ef4444';
        }
        console.error(error);
    }

    updatePrintStyles() {
        const orientation = this.settings?.orientation || 'portrait';
        document.body.classList.toggle('landscape', orientation === 'landscape');
        const styleEl = document.getElementById('printStyles');
        if (styleEl) {
            styleEl.textContent = `@page { size: A4 ${orientation}; margin: 0; }`;
        }
    }

    /**
     * Główna metoda generująca arkusze A4:
     * 1. Wywołuje deterministyczny silnik JS i otrzymuje PDF A4.
     * 2. Rysuje fizyczne strony A4 z komórkami w milimetrach i obrazami kart wyrenderowanymi przez silnik.
     */
    async generate() {
        if (this.busy || !this.config) return;
        this.pdfUrl = null;
        this.setBusy(true);
        if (this.loadingText) this.loadingText.textContent = 'Renderowanie kart i składanie PDF...';
        if (this.loadingDetails) this.loadingDetails.textContent = 'Deterministyczny silnik renderuje karty i plik PDF A4';
        if (this.loadingProgressFill) this.loadingProgressFill.style.width = '35%';
        if (this.statusInfo) {
            this.statusInfo.textContent = 'Generowanie deterministycznego PDF i renderowanie arkuszy...';
            this.statusInfo.style.color = '#38bdf8';
        }

        // Odczekaj klatkę animacji, aby przeglądarka od razu wyświetliła obracający się spinner
        await new Promise(r => requestAnimationFrame(() => setTimeout(r, 25)));

        try {
            this.refreshFromEditor();
            this.populateParticipants();
            const settings = this.readSettings();
            this.settings = settings;
            this.config.printSettings = settings;

            this.updatePrintStyles();
            if (this.loadingProgressFill) this.loadingProgressFill.style.width = '55%';

            // 1. Zleć sklejenie arkusza A4 PDF oraz wygenerowanie kart deterministycznemu silnikowi JS w jednym zadaniu:
            const data = await this.json('api/render-js.php?action=all', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ config: this.config, participants: this.participants })
            });

            if (!data.pdfUrl) throw new Error('Silnik nie zwrócił pliku PDF.');
            this.pdfUrl = data.pdfUrl;

            if (this.loadingText) this.loadingText.textContent = 'Układanie kart na fizycznych arkuszach A4...';
            if (this.loadingDetails) this.loadingDetails.textContent = `Generowanie arkuszy (${(data.files || []).length} kart)`;
            if (this.loadingProgressFill) this.loadingProgressFill.style.width = '85%';
            await new Promise(r => requestAnimationFrame(() => setTimeout(r, 20)));

            // 2. Wygeneruj fizyczne arkusze HTML dla wizualnego edytora
            await this.generateVisualSheets(data.files || []);

            if (this.statusInfo) {
                this.statusInfo.textContent = 'Gotowe — podgląd i pobieranie używają tego samego pliku PDF.';
                this.statusInfo.style.color = '#10b981';
            }
            if (this.loadingProgressFill) this.loadingProgressFill.style.width = '100%';
            if (this.loadingText) this.loadingText.textContent = 'Gotowe!';
            await new Promise(r => setTimeout(r, 120));

            // Poinformuj główne okno o nowych ustawieniach druku
            if (this.readEditor() && window.opener) {
                window.opener.postMessage({ type: 'idgen:print-settings', settings: this.config.printSettings }, location.origin);
            }
        } catch (error) {
            this.error(error);
        } finally {
            this.setBusy(false);
        }
    }

    /**
     * Renderuje fizyczne arkusze stron A4 wewnątrz kontenera .pages-container
     */
    async generateVisualSheets(generatedFiles = []) {
        const fileMap = new Map((generatedFiles || []).map(f => [String(f.id), f.url]));
        this.pagesContainer.innerHTML = '';

        const tmpl = this.config.template || {};
        const cardW_px = tmpl.width || 1134;
        const cardH_px = tmpl.height || 720;

        // Wymiary karty w mm przy 300 DPI
        const cardW_mm = cardW_px * 25.4 / 300;
        const cardH_mm = cardH_px * 25.4 / 300;

        const isLandscape = this.settings.orientation === 'landscape';
        const pageW_mm = isLandscape ? this.A4_HEIGHT_MM : this.A4_WIDTH_MM;
        const pageH_mm = isLandscape ? this.A4_WIDTH_MM : this.A4_HEIGHT_MM;

        const bleed_mm = this.settings.bleed || 0;
        const margin_mm = this.settings.margin ?? 5;
        const gap_mm = this.settings.gap ?? 2;

        const cellW_mm = cardW_mm + bleed_mm * 2;
        const cellH_mm = cardH_mm + bleed_mm * 2;

        const cols = Math.max(1, Math.floor((pageW_mm - margin_mm * 2 + gap_mm + 1e-9) / (cellW_mm + gap_mm)));
        const rows = Math.max(1, Math.floor((pageH_mm - margin_mm * 2 + gap_mm + 1e-9) / (cellH_mm + gap_mm)));
        const perPage = cols * rows;

        const visible = this.participants.filter(p => !p.hidden);
        const blanksCount = this.settings.blanks || 0;
        const totalItems = visible.length + blanksCount;
        const totalPages = Math.ceil(totalItems / perPage);

        // Uaktualnij statystyki
        if (this.statIdsPerPage) this.statIdsPerPage.textContent = perPage;
        if (this.statPages) this.statPages.textContent = totalPages;
        if (this.statLayout) this.statLayout.textContent = `${cols} × ${rows}`;

        const gridW_mm = cols * cellW_mm + (cols - 1) * gap_mm;
        const gridH_mm = rows * cellH_mm + (rows - 1) * gap_mm;
        const startX_mm = (pageW_mm - gridW_mm) / 2;
        const startY_mm = (pageH_mm - gridH_mm) / 2;

        let itemIndex = 0;
        let blankPreviewPromise = null;
        const getBlankPreviewUrl = () => {
            if (!blankPreviewPromise) {
                const blankParticipant = {
                    id: '_blank',
                    nick: '',
                    ...(this.settings.blankImage ? { cutie_mark_image_path: this.settings.blankImage } : {})
                };
                blankPreviewPromise = this.fetchCardPreviewUrl(blankParticipant);
            }
            return blankPreviewPromise;
        };

        for (let pageNum = 0; pageNum < totalPages; pageNum++) {
            const page = document.createElement('div');
            page.className = 'page';
            page.style.width = pageW_mm + 'mm';
            page.style.height = pageH_mm + 'mm';

            for (let r = 0; r < rows && itemIndex < totalItems; r++) {
                for (let c = 0; c < cols && itemIndex < totalItems; c++) {
                    const isBlank = itemIndex >= visible.length;
                    const participant = isBlank
                        ? { id: `blank_${itemIndex - visible.length + 1}`, nick: '' }
                        : visible[itemIndex];

                    const cellX = startX_mm + c * (cellW_mm + gap_mm);
                    const cellY = startY_mm + r * (cellH_mm + gap_mm);
                    const idX = cellX + bleed_mm;
                    const idY = cellY + bleed_mm;

                    // Komórka identyfikatora
                    const cell = document.createElement('div');
                    cell.className = 'id-cell';
                    cell.style.left = idX + 'mm';
                    cell.style.top = idY + 'mm';
                    cell.style.width = cardW_mm + 'mm';
                    cell.style.height = cardH_mm + 'mm';
                    cell.title = isBlank
                        ? 'Blank (pusty identyfikator)'
                        : `Identyfikator: ${participant.nick} (Kliknij, aby pobrać PNG)`;

                    // Obrazek karty pobierany bezpośrednio ze wspólnego silnika!
                    const img = document.createElement('img');
                    img.alt = participant.nick || 'ID';
                    
                    // Natychmiastowe podstawienie gotowego obrazu wyrenderowanego przez jądro silnika:
                    if (!isBlank && fileMap.has(String(participant.id))) {
                        img.src = fileMap.get(String(participant.id));
                    } else if (isBlank) {
                        getBlankPreviewUrl().then(url => {
                            if (url) img.src = url;
                        });
                    } else {
                        this.renderCardToImage(participant, img);
                    }

                    // Kliknięcie na dowolną kartę pobiera ten identyfikator w pełnej rozdzielczości PNG!
                    if (!isBlank) {
                        cell.onclick = () => {
                            this.downloadParticipantPNG(participant);
                        };
                    }

                    cell.appendChild(img);
                    page.appendChild(cell);

                    // Znaczniki cięcia
                    if (this.settings.showCropMarks) {
                        this.addCropMarks(page, cellX, cellY, cellW_mm, cellH_mm, cardW_mm, cardH_mm, bleed_mm);
                    }

                    itemIndex++;
                }
            }

            // Stopka numeru strony
            const footer = document.createElement('div');
            footer.className = 'page-number no-print';
            footer.textContent = `Strona ${pageNum + 1} / ${totalPages} | ${cols}×${rows} ID na arkuszu A4 | Margines: ${margin_mm}mm, Odstęp: ${gap_mm}mm, Spady: ${bleed_mm}mm`;
            page.appendChild(footer);

            this.pagesContainer.appendChild(page);
        }
    }

    async fetchCardPreviewUrl(participant) {
        try {
            const res = await fetch('api/preview.php', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ config: this.config, participant })
            });
            if (res.ok) {
                const blob = await res.blob();
                return URL.createObjectURL(blob);
            }
        } catch (e) {
            console.warn('Nie udało się wyrenderować podglądu karty:', e);
        }
        return null;
    }

    /**
     * Renderuje kartę do <img> za pomocą endpointu api/preview.php
     */
    async renderCardToImage(participant, imgElement) {
        const url = await this.fetchCardPreviewUrl(participant);
        if (url) imgElement.src = url;
    }

    addCropMarks(page, cellX, cellY, cellW, cellH, idW, idH, bleed) {
        const markLen = 3; // mm
        const left = cellX + bleed;
        const right = cellX + bleed + idW;
        const top = cellY + bleed;
        const bottom = cellY + bleed + idH;

        // Lewy górny róg:
        this.addMark(page, left, top - markLen, 'vertical', markLen);
        this.addMark(page, left - markLen, top, 'horizontal', markLen);

        // Prawy górny róg:
        this.addMark(page, right, top - markLen, 'vertical', markLen);
        this.addMark(page, right, top, 'horizontal', markLen);

        // Lewy dolny róg:
        this.addMark(page, left, bottom, 'vertical', markLen);
        this.addMark(page, left - markLen, bottom, 'horizontal', markLen);

        // Prawy dolny róg:
        this.addMark(page, right, bottom, 'vertical', markLen);
        this.addMark(page, right, bottom, 'horizontal', markLen);
    }

    addMark(page, x, y, direction, len) {
        const mark = document.createElement('div');
        mark.className = `crop-mark ${direction}`;
        mark.style.left = x + 'mm';
        mark.style.top = y + 'mm';
        page.appendChild(mark);
    }

    async autoOptimize() {
        if (this.busy || !this.config) return;
        try {
            const settings = this.readSettings();
            const tmpl = this.config.template || {};
            const cardW_px = tmpl.width || 1134;
            const cardH_px = tmpl.height || 720;
            const w_mm = cardW_px * 25.4 / 300 + settings.bleed * 2;
            const h_mm = cardH_px * 25.4 / 300 + settings.bleed * 2;

            const capacity = (pageW, pageH) =>
                Math.max(0, Math.floor((pageW - settings.margin * 2 + settings.gap) / (w_mm + settings.gap))) *
                Math.max(0, Math.floor((pageH - settings.margin * 2 + settings.gap) / (h_mm + settings.gap)));

            const portraitCap = capacity(this.A4_WIDTH_MM, this.A4_HEIGHT_MM);
            const landscapeCap = capacity(this.A4_HEIGHT_MM, this.A4_WIDTH_MM);

            document.getElementById('orientationSelect').value = landscapeCap > portraitCap ? 'landscape' : 'portrait';
            await this.generate();
        } catch (error) {
            this.error(error);
        }
    }

    async downloadParticipantPNG(participant) {
        if (this.busy) return;
        this.setBusy(true);
        try {
            const data = await this.json('api/render-js.php?action=single', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ config: this.config, participants: [participant] })
            });
            if (!data.files?.[0]?.url) throw new Error('Silnik nie zwrócił pliku PNG.');
            this.download(data.files[0].url, data.files[0].file);
        } catch (error) {
            this.error(error);
        } finally {
            this.setBusy(false);
        }
    }

    async downloadSingle() {
        if (this.busy || !this.config) return;
        const selectedId = document.getElementById('participantSelect').value;
        this.refreshFromEditor();
        const participant = this.participants.find(p => !p.hidden && String(p.id) === selectedId);
        if (!participant) return this.error(new Error('Wybrany identyfikator nie jest dostępny.'));
        await this.downloadParticipantPNG(participant);
    }
}

window.addEventListener('DOMContentLoaded', () => { 
    window.printA4Generator = new PrintA4Generator(); 
});
