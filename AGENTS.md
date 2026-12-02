# Instrukcja dla agenta — IDGen Studio

Ten dokument opisuje, jak programowo dodawać i modyfikować dane w **IDGen Studio**: uczestników (nicki, zdjęcia, metadane), podkład identyfikatora oraz konfigurację pozycji i wyglądu elementów.

Wszystkie wymiary i współrzędne na szablonie są podawane w **pikselach przy 300 DPI** (np. `1063×673 px` ≈ `90×57 mm`).

---

## 1. Gdzie znajdują się dane

Domyślny katalog danych to `data/` (można go nadpisać zmienną środowiskową `IDGEN_DATA_DIR`):

- `data/database.json` — lista uczestników (tablica obiektów JSON).
- `data/config.json` — konfiguracja szablonu, pozycji elementów, nadpisań per uczestnik i druku A4.
- `data/templates/` — grafiki podkładów (tła kart) oraz nakładki (`multiplier.png`).
- `uploads/` — zdjęcia / awatary uczestników.
- `fonts/` i `data/fonts.json` — lokalne pliki fontów (`.ttf`, `.otf`, `.woff`, `.woff2`). Silnik ma wyłączone fonty systemowe (`DISABLE_SYSTEM_FONTS_LOAD=1`), więc używaj fontów z `data/fonts.json` (np. `"zai Olivetti-Underwood Studio 21 Typewriter"`, `"celestia"`, `"IMFePIrm29P"`).

> **Uwaga:** Przy zapisie przez API (`POST /api/config`), `server.js` nadpisuje wyłącznie `config.json` oraz pola `nick` i `vip` w `database.json`. Pełne dodawanie/usuwanie rekordów i metadanych wykonuje się bezpośrednio w `data/database.json`.

---

## 2. Dodawanie uczestników: nicki, zdjęcia i metadane (`data/database.json`)

`data/database.json` to tablica obiektów JSON. Przykładowy wpis:

```json
[
  {
    "id": "uczestnik_001",
    "nick": "Sparkle Glitch",
    "fullname": "Twilight Sparkle",
    "contact": "@sparkleglitch",
    "cosplay": "Cyber Twilight",
    "vip": "Nie",
    "role": "PRELEGENT",
    "nowe_pole": "Scena Główna",
    "cutie_mark_image_path": "uploads/sparkle_glitch_ref.jpg",
    "uwagi": "Dowolne własne metadane",
    "hidden": false
  }
]
```

### Znaczenie pól uczestnika

| Pole | Wymagane | Opis |
|---|---|---|
| `id` | Tak | Unikalny identyfikator (string). Służy jako klucz w `participantOverrides` oraz w nazwach plików eksportu PNG. |
| `nick` | Tak | Główny tekst wyświetlany w elemencie `nick` (jeśli brak, `server.js` podstawia `fullname`, a `engine.js` `"UCZESTNIK"`). |
| `cutie_mark_image_path` | Nie | Ścieżka do zdjęcia uczestnika względem katalogu głównego, np. `"uploads/avatar.png"`. Silnik akceptuje też aliasy `photo_path` oraz `new_photo_name`. `server.js` normalizuje nazwę do `uploads/<basename>`. Plik musi fizycznie istnieć, inaczej renderowanie zakończy się błędem. |
| `vip` | Nie | `"Tak"` lub `"Nie"`. Jeśli w szablonie istnieje element `role` i uczestnik nie ma jawnego pola `role` ani `text_uczestnik`, wartość `"Tak"` ustawi rolę na `"VIP"`. |
| `hidden` | Nie | Jeśli `true`, uczestnik jest całkowicie pomijany w API, podglądzie i eksporcie PNG/PDF/ZIP. |
| *własne metadane* | Nie | Możesz dodać dowolne pola (np. `fullname`, `contact`, `cosplay`, `uwagi`, `nowe_pole`). Zostaną zachowane przy zapisach i mogą być wyświetlane na identyfikatorze przez elementy `text_*` (patrz sekcja 4). |

### Dodawanie zdjęcia uczestnika

1. Skopiuj plik graficzny (`.png`, `.jpg`, `.jpeg`, `.webp`) do katalogu `uploads/`, np. `uploads/jan_kowalski.png`.
2. Ustaw w rekordzie w `data/database.json`:
   ```json
   "cutie_mark_image_path": "uploads/jan_kowalski.png"
   ```

---

## 3. Podkład identyfikatora i nakładka (`data/templates/` + `data/config.json`)

### Dodanie nowego podkładu (tła)

1. Umieść obraz tła w `data/templates/`, np. `data/templates/moj-podklad.png` (lub wyślij przez `POST /api/upload` jako `multipart/form-data`).
2. W `data/config.json` ustaw obiekt `template`:
   ```json
   "template": {
     "width": 1063,
     "height": 673,
     "background": "/data/templates/moj-podklad.png",
     "elements": { ... }
   }
   ```
   - `width` i `height` muszą być dodatnimi liczbami całkowitymi (piksele przy 300 DPI).
   - `background` wskazuje ścieżkę do pliku tła (np. `"/data/templates/moj-podklad.png"` lub `"data/templates/moj-podklad.png"`).

### Nakładka mnożąca (`multiplier`)

Opcjonalna warstwa nakładana na wierzch karty w trybie `multiply` (domyślnie `data/templates/multiplier.png`):

```json
"multiplier": {
  "enabled": true,
  "path": "data/templates/multiplier.png",
  "opacity": 1,
  "x": 0,
  "y": 0,
  "width": 1063,
  "height": 673
}
```

---

## 4. Konfiguracja pozycji i wyglądu elementów (`template.elements`)

Wszystkie elementy znajdują się w `data/config.json` pod kluczem `template.elements`.

### Pozycja i rozmiar nicku (`template.elements.nick`)

```json
"nick": {
  "x": 267,
  "y": 525,
  "width": 598,
  "height": 128,
  "rotation": 0,
  "fontSize": 52,
  "maxFontSize": 80,
  "autoFit": true,
  "allowMultiline": true,
  "fontFamily": "zai Olivetti-Underwood Studio 21 Typewriter",
  "fontColor": "#ff2f2f",
  "textAlign": "center",
  "fontWeight": "normal",
  "showNickBorder": false,
  "nickBorderColor": "#ff2c27",
  "nickBorderWidth": 3,
  "gradientEnabled": false,
  "gradientAngle": 297,
  "gradientColor2": "#053199",
  "shadowEnabled": false
}
```

- `x`, `y` — lewy górny róg ramki tekstu (w pikselach od lewego górnego rogu karty; wartość `0` jest w pełni respektowana).
- `width`, `height` — wymiary ramki tekstu.
- `rotation` — obrót w stopniach wokół środka elementu.
- `autoFit: true` — automatycznie skaluje font (maksymalnie do `maxFontSize`), aby zmieścił się w `width × height`. Przy `allowMultiline: true` zawija wiersze.

### Pozycja i rozmiar zdjęcia (`template.elements.image`)

```json
"image": {
  "x": 702,
  "y": 88,
  "width": 301,
  "height": 512,
  "objectFit": "contain",
  "borderRadius": 0,
  "showBorder": false,
  "borderWidth": 3,
  "borderColor": "#ffffff",
  "borderGradientEnabled": false,
  "borderShadowEnabled": false
}
```

- `x`, `y`, `width`, `height` — prostokąt docelowy na karcie.
- `objectFit`: `"contain"` (całe zdjęcie w ramce z zachowaniem proporcji) lub `"cover"` (wypełnia całą ramkę i przycina nadmiar).
- `borderRadius` — zaokrąglenie rogów w pikselach.

### Dodatkowe pola tekstowe i metadane (`role`, `text_*`)

Każdy inny klucz w `template.elements` (poza `nick`, `image`, `multiplier`) jest renderowany jako pole tekstowe:

```json
"text_cosplay": {
  "x": 50,
  "y": 420,
  "width": 300,
  "height": 40,
  "field": "cosplay",
  "text": "",
  "fontSize": 24,
  "fontColor": "#ffffff",
  "fontFamily": "celestia",
  "textAlign": "left",
  "fontWeight": "normal",
  "rotation": 0,
  "autoFit": true,
  "allowMultiline": true
}
```

Jak `engine.js` pobiera wartość tekstu dla takiego elementu:
1. Najpierw sprawdza `participant[cfg.field]` (lub `participant[klucz_bez_prefiksu_text_]`, np. dla `text_cosplay` szuka `participant.cosplay`).
2. Następnie `participant[klucz]`.
3. Dla klucza `role`: sprawdza `participant.role`, `participant.text_uczestnik`, a jeśli brak — używa `participant.vip === "Tak" ? "VIP" : (cfg.text || "UCZESTNIK")`.
4. Jeśli żadne pole uczestnika nie jest ustawione, używa stałego tekstu z `cfg.text`.

### Indywidualne nadpisanie pozycji dla konkretnego uczestnika (`participantOverrides`)

Aby przesunąć nick lub zdjęcie tylko jednej osobie (bez zmiany szablonu bazowego), dodaj wpis w `config.participantOverrides[participant.id]` z flagą `"unlocked": true`:

```json
"participantOverrides": {
  "uczestnik_001": {
    "unlocked": true,
    "nick": {
      "x": 113,
      "y": 223,
      "width": 598,
      "height": 128
    },
    "image": {
      "x": 702,
      "y": 88,
      "width": 301,
      "height": 512
    }
  }
}
```

Uwaga: gdy `"unlocked": true`, `engine.js` renderuje **tylko** elementy obecne wewnątrz `participantOverrides[id]` (scalając je z elementami bazowymi `template.elements`), więc zachowaj w nadpisaniu wszystkie elementy, które mają być widoczne na tej karcie.

### Ustawienia druku A4 (`printSettings`)

```json
"printSettings": {
  "orientation": "landscape",
  "bleed": 0,
  "margin": 3,
  "gap": 2,
  "showCropMarks": true,
  "blanks": 0
}
```

Wartości `bleed`, `margin`, `gap` są w milimetrach; `orientation` przyjmuje `"portrait"` lub `"landscape"`.

---

## 5. Szybka weryfikacja po zmianach

Po edycji plików w `data/`:

1. Uruchom testy automatyczne:
   ```bash
   npm test
   ```
2. Możesz wyrenderować podgląd pojedynczej karty lub paczkę przez serwer HTTP (`npm run serve`):
   - `GET http://127.0.0.1:8085/api/participants` — lista aktywnych uczestników.
   - `POST http://127.0.0.1:8085/api/preview` z JSON `{ "config": ..., "participant": ... }` — zwraca PNG karty.
   - `GET http://127.0.0.1:8085/api/download?action=a4pdf` — generuje i pobiera gotowy PDF A4.
   - `GET http://127.0.0.1:8085/api/download?action=zip` — generuje i pobiera archiwum ZIP z PNG.
