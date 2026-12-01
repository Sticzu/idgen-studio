# Raport napraw i testów IDGen

## Wynik

Aktualna weryfikacja po dodaniu uchwytów rozmiaru i workera podglądu: **88 testów, 88 zaliczonych, 0 błędów, 0 pominiętych**. Raport bazowy poniżej opisuje wcześniejszy zestaw 40 testów; szczegóły aktualizacji są na końcu. Testy używają katalogów tymczasowych i nie zmieniają właściwej bazy użytkownika.

Polecenie odtwarzające:

```bash
nix-shell /media/disk4/sticzu/projekty_ext/idgen/shell.nix --run 'npm test'
```

## Znalezione i naprawione błędy

| Błąd przed naprawą | Skutek | Naprawa / dowód |
|---|---|---|
| Zapis konfiguracji pomijał zmienione dane uczestników | Nick i VIP wracały po odświeżeniu; eksport brał poprzednią bazę | Zapis nick/VIP razem z konfiguracją, zachowanie ukrytych rekordów i obcych pól; test zapisu i ponownego odczytu |
| PDF/download odczytywały zapisany stan zamiast aktualnej edycji | Niezapisane przesunięcia i tekst nie trafiały do pliku | Wszystkie aktywne eksporty wysyłają bieżący snapshot konfiguracji i uczestników |
| Kilka niezależnych rendererów, różne fonty i reguły rysowania | Inny wygląd podglądu, PNG i arkusza | Jedna implementacja w `/media/disk4/sticzu/projekty_ext/idgen/engine.js`; podgląd pobiera PNG z tego silnika |
| Pobieranie PNG z canvasa edytora zawierającego zaznaczenie | Ramki pomocnicze trafiały do pliku | Osobny canvas prowadnic; pobieranie PNG z silnika; porównanie bajtów preview/export |
| `x || default`, `y || default` | Prawidłowe zero zastępowane domyślną pozycją | Zachowane zera; asercje pozycji/pikseli i rzeczywista edycja X=0 |
| Kłódka kopiowała tylko część elementów, nadpisania scalały się płytko | Utrata parametrów albo zmiany przenikające między kartami | Głęboki snapshot wszystkich elementów i niezależność obiektów; testy częściowych nadpisań, ponownego zamknięcia kłódki i dziedziczenia |
| Każde wejście formularza przepisywało pozostałe pola | Jedna zmiana mogła nadpisywać ustawienia niewidocznych kontrolek | Edycja pojedynczej właściwości bez przepisywania pozostałych |
| Asynchroniczne ładowanie obrazu nie kontrolowało kolejności | Po szybkim przełączaniu mógł wrócić podgląd poprzedniej karty | Numerowanie rewizji i odrzucanie nieaktualnych wyników fetch/decode |
| Zaznaczenie przełączane już przy rozpoczęciu przeciągania; brak obrotu w hit-test | Przeciąganie odznaczało obiekt, kliknięcia obróconego nicku były nieprecyzyjne | Rozdzielenie kliknięcia i drag, odwrotna transformacja obrotu, pointer capture; testy stanów i rzeczywiste przeciągnięcie |
| Brak kompletnej obsługi fontów, wyrównania, wagi i autofit | Tekst miał inne metryki lub wychodził poza pole | Rejestr lokalnych plików fontów, brak domyślnego fontu systemowego, dopasowanie wielowierszowe; testy geometrii i pikseli |
| Stała siatka PDF rozciągała grafikę do rozmiaru komórki | Zmienione proporcje i fizyczny rozmiar identyfikatora | Rozmiar karty z pikseli przy 300 DPI, rzeczywiste A4, wyliczanie siatki/marginesów; testy macierzy PDF i `pdfinfo` |
| Data/metadane PDF zmieniały wynik każdego renderowania | Brak deterministyczności bajtowej | Stałe metadane; powtórzony render porównany bajtowo i SHA-256 |
| Brakujące/uszkodzone grafiki były pomijane; błąd procesu mógł dać stary PDF | Pozorny sukces i niekompletny lub nieaktualny dokument | Jawne błędy HTTP/JSON; oddzielne katalogi zadań; test braku pliku wynikowego po błędzie |
| Nazwy plików brały nieoczyszczone ID, wspólne ścieżki eksportów | Wyjście poza katalog, kolizje wyników i mieszanie paczek | Oczyszczanie ID/nicku, osobny katalog zadania i ZIP tylko z jego wyników |
| Ukryci uczestnicy nie byli wykluczani przez silnik | Niespójność listy i eksportu | Jednolite filtrowanie w API i rendererze; testy PNG/PDF/ZIP |
| Router zwracał stronę główną zamiast 404 i serwował pliki źródłowe/JSON | Maskowanie brakujących plików, ujawnienie konfiguracji i sekretów w źródłach | Jawne typy i katalogi zasobów, blokada źródeł, `.git`, prywatnych JSON i traversalu |
| API miało automatyczne obejście logowania dla loopback | Lokalny adres zastępował poprawną autoryzację | Usunięte obejście; testy 401 dla API bez sesji |
| Electron ładował HTTP z `nodeIntegration: true`, bez izolacji kontekstu | Kod w rendererze miał dostęp do Node.js | Sandbox, context isolation, brak Node w rendererze, ograniczenie nawigacji/okien do lokalnej aplikacji; sprawdzone w uruchomionym Electronie |
| Launcher używał stałego portu i nie zarządzał niezawodnie serwerem | Ryzyko użycia obcego serwera lub pozostawienia procesu | Własny serwer loopback, wykrywanie gotowości, kontrolowany port i sprzątanie własnych dzieci; test zajętego portu i rzeczywiste zamknięcie |

## Zakres testów automatycznych

- `/media/disk4/sticzu/projekty_ext/idgen/tests/engine.test.js`: 14 testów; piksele, kadrowanie i clipping, ramki, fonty, wielowierszowość, dziedziczenie, brakujące grafiki, izolacja eksportów, paginacja, format A4, determinizm PNG/PDF, błędne dane.
- `/media/disk4/sticzu/projekty_ext/idgen/tests/editor.test.js`: 13 testów; właściciel zmian, kłódki, częściowe nadpisania, round-trip zapisu, zero/false, transformacje, cykl click/drag/cancel, kolejność podglądów.
- `/media/disk4/sticzu/projekty_ext/idgen/tests/api.test.js`: 11 testów; autoryzacja, 404/ochrona plików, trwałość danych, odrzucanie nieprawidłowych zapisów, zgodność preview/PNG, PDF i izolacja zadań, jawne błędy, fonty, zawartość ZIP.
- `/media/disk4/sticzu/projekty_ext/idgen/tests/launcher.test.js`: 2 testy; błędne porty i brak przejęcia/ubicia obcej usługi.
- Sprawdzona składnia endpointów PHP, routera PHP i launchera bash.

## Rzeczywiste działanie aplikacji

Sprawdzone przez Chromium i uruchomiony Electron, na izolowanej kopii danych:

1. Wczytanie 6 profili i podglądu z silnika bez błędu JavaScript.
2. Odblokowanie pierwszej karty, zmiana fontu na Celestię, nick z polskimi znakami, X=0, wyłączenie drukowanej ramki zdjęcia.
3. Przeciągnięcie zdjęcia o 40×20 pikseli projektu; zaznaczenie pozostało po puszczeniu. Drugie kliknięcie odznaczyło zdjęcie; pomocnicza ramka nadal była widoczna.
4. Przełączenie na drugą kartę nie przeniosło indywidualnych zmian.
5. Zapis i przeładowanie strony zachowały nick, font, X=0, pozycję zdjęcia oraz wyłączone obramowanie.
6. Pobrany PNG obejrzany: brak prowadnic edytora, poprawny font i aktualne dane.
7. Kliknięte trzy drogi eksportu: „Generuj Masowo JS”, „Pobierz PDF A4”, „Arkusz A4”. Wygenerowane PDF-y miały identyczny SHA-256:

   `6d002a905af3bf420bd7b5ab8162189186d2e7e9a6801b3e55fe6547326799ef`

8. `pdfinfo`: 1 strona, 595.276×841.89 pt (A4), 4 844 306 bajtów. Dokument zrasteryzowany i obejrzany: 6 kart, zachowane proporcje i znaczniki cięcia.
9. Osobny widok ustawień A4 wygenerował poziome A4: 841.89×595.276 pt; brak błędów JavaScript.
10. Electron: `typeof require` i `typeof process` w rendererze zwracały `undefined`; przycisk A4 otworzył lokalny PDF.
11. Launcher uruchomiony z `/tmp` uruchomił aplikację i po SIGTERM zwolnił swój port 18087. Nie zmieniał istniejącego serwera użytkownika.

## Porządek po naprawie

Usunięte nieużywane alternatywne renderery C++/PHP/starego JS i ich endpointy. Aktywna ścieżka to `/media/disk4/sticzu/projekty_ext/idgen/engine.js` → `/media/disk4/sticzu/projekty_ext/idgen/engine-job.js` → `/media/disk4/sticzu/projekty_ext/idgen/api/render-js.php` lub `/media/disk4/sticzu/projekty_ext/idgen/api/preview.php`. Usunięte nieużywane zależności jsdom/fontverter. Nowe eksporty i blokada zapisu są ignorowane przez Git; istniejąca historia nie została przepisana.

## Ograniczenia i ważne uwagi

- Determinizm bajtowy potwierdzony w bieżącym środowisku i z zainstalowanymi wersjami bibliotek. Nie wykonano porównania między różnymi systemami/wersjami natywnej biblioteki canvas. Electron sam w sobie nie gwarantuje zgodności pikseli; zapewnia ją wspólny renderer.
- Dawne ustawienia Arial/Verdana/Georgia/Times/sans-serif/serif są jawnie mapowane na dołączony IMFePIrm29P, Courier/monospace na Olivetti. Interfejs pokazuje takie mapowanie; nie udaje obecności fontów systemowych. Można wybrać faktycznie dołączoną czcionkę.
- Plik JSON jest źródłem prawdy; zapis zachowuje nieedytowane pola i ukryte rekordy. Nie testowano awarii zasilania pomiędzy podmianą dwóch plików konfiguracji/bazy.
- W istniejącej historii Git pozostają wcześniejsze dane/eksporty i stare hasło dostępowe. Nie publikować tej historii bez przeglądu danych i rotacji hasła. Nie zmieniano hasła na zdalnym serwerze.
- Zmiany są lokalne, bez nowego commita i bez wdrożenia na serwer zdalny.

## Aktualizacja: rozmiary WYSIWYG i szybkość podglądu

- Naprawiono przepełnianie siatek inspektora i minimalne szerokości inputów/selectów. Rzeczywisty interfejs przy 1280×900: zero wystających kontrolek, szerokość przewijania panelu równa szerokości panelu (383 px).
- Zaznaczone zdjęcie i nick mają cztery narożne uchwyty o stałym rozmiarze ekranowym. Przeciwny narożnik pozostaje zakotwiczony; obsługiwany jest obrót nicku i minimalny dodatni rozmiar. Pola liczbowe szerokości/wysokości nicku są synchronizowane z myszką.
- Podczas gestu geometria i kontrolki reagują natychmiast; zdjęcie ma lokalny podgląd kadru. Tekst jest finalnie przeliczany przez wspólny silnik po puszczeniu myszy. Nie wysyła się żądań silnika dla każdego ruchu.
- W teście GUI zdjęcie zmieniono z 301×512 na 261×452 px; obrócony nick z 590×170 na 617,71×197,52 px. Błąd położenia przeciwległego narożnika wyniósł około 1,4e-14 px. Rozmiary zachowały się po zapisie i odświeżeniu; pobrano PNG.
- Naprawiono znaleziony podczas testu GUI dryf współrzędnych: transformacja ekranu jest zamrażana na początku gestu, a etykiety wyświetlają najwyżej dwa miejsca po przecinku.
- Launcher utrzymuje prywatny worker Node na sockecie Unix z tokenem. Bufor obrazów ma limit i unieważnianie po zmianie pliku; fonty po wymianie pliku przeładowują również natywne cache. Brak workera oznacza prawdziwy render jednorazowy, nie stary obrazek.

Pomiar HTTP dla tego samego identyfikatora w bieżącym środowisku (mediana trzech kolejnych żądań; pomiar równolegle z testami):

| Tryb | Mediana podglądu |
|---|---:|
| Osobny proces Node na żądanie | 518 ms |
| Utrzymywany worker i cache | 233 ms |

Oba tryby zwróciły identyczne bajty PNG, SHA-256 `4bb7e706115c1714614f31b8c275463c17feab1e1158d6e5dc9f76825aa5c00b`.

Końcowe `npm test`: 88/88. Nowe przypadki obejmują wszystkie narożniki i obroty, minimalne rozmiary, zachowanie kłódek, wymianę/usuwanie obrazów i fontów, autoryzację workera, zgodność bajtową z eksportem i sprzątanie procesu/socketu. Pierwsze uruchomienie wykryło problem unieważniania natywnego cache fontów; został naprawiony i test regresji przechodzi.
