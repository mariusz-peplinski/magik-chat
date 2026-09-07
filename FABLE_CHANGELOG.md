# Magik Chat 2.0 – raport ze zmian

Data: 2026-09-07. Punkt wyjścia: commit `9092317` (stan z maja 2026, Electron 30 / React 18 / Vite 5, obsługa `kimi`, `claude`, `codex`, `gemini`).

## Stan wyjściowy

- Aplikacja się budowała, ale w praktyce nie działała z aktualnymi CLI: Codex i Gemini były spawnowane przez `cmd.exe` (`shell: true`), więc prompty z cudzysłowami i nowymi liniami się psuły; Gemini CLI został zastąpiony przez Antigravity (`agy`); lista modeli była zaszyta na sztywno (`gemini-2.5-*`, `claude-opus/sonnet` bez wersji).
- Cała logika (1500 linii) siedziała w jednym `App.tsx`; główny proces miał 260 linii z duplikacją.
- W repo leżały artefakty buildów (`release/` 408 MB, `dist/`, `dist-electron/`), a `.gitignore` ich nie wykluczał. Repo nie miało też inicjalizowanego gita; zrobiłam `git init` i commit bazowy przed zmianami.

## Toolchain i zależności

- Electron 30 → 44, React 18 → 19, Vite 5 → 8, `@vitejs/plugin-react` 4 → 6, TypeScript 5.9, `@types/node` 24, `concurrently` 10, `wait-on` 9. `marked` bez zmian (18).
- `vite.config.ts` → `vite.config.mts` (ESM; usuwa ostrzeżenie Vite), `strictPort` na 5173, żeby `wait-on` nie wisiał, gdy port jest zajęty.
- Wtyczka Vite wstrzykuje CSP: w buildzie ścisłe (`script-src 'self'`), w dev z `'unsafe-inline'`, bo React Fast Refresh wymaga inline preambuły (bez tego `npm run dev` dawał pusty ekran).
- `tsconfig.electron.json` kompiluje też `shared/`; entry to `dist-electron/electron/main.js`.
- electron-builder: tylko portable win x64 (usunięte nsis/mac/linux, które nie były używane).
- `.gitignore` obejmuje `node_modules`, `dist`, `dist-electron`, `release`, `*.log`.

## Architektura (refactor)

Kod podzielony na moduły; łącznie ~2000 linii zamiast ~1900 w dwóch plikach, ale z typami dzielonymi między procesami i bez duplikacji:

- `shared/types.ts` – wszystkie typy przechodzące przez IPC, `Settings`, `UiState`, `Message`.
- `shared/catalog.ts` – katalog provider → modele → efforty, domyślne ustawienia, walidacja override'ów.
- `electron/agents.ts` – wykrywanie CLI na PATH (rozpakowywanie npm-owych shimów `.cmd` do `node x.js` lub `.exe`, bez shella), budowanie argv per provider, spawn, parsowanie wyjścia, anulowanie, timeout.
- `electron/store.ts` – atomowe zapisy JSON w `~/.magik-chat/`.
- `electron/main.ts` – tylko okno i wiring IPC.
- `src/App.tsx` (orkiestracja), `src/components/{Roster,MessageCard,Modals}.tsx`, `src/lib/chat.ts`, `src/styles.css`.

## Providerzy i modele

Każde CLI sprawdziłam ręcznie na tej maszynie i dobrałam flagi do wersji:

| Provider | Wersja | Jak jest wołany |
|---|---|---|
| claude 2.1.263 | prompt na stdin, `--output-format json` (koszt i tokeny), `--no-session-persistence`, `--safe-mode` (opcja), `--effort`, read-only przez `--allowedTools Read,Glob,Grep,WebSearch,WebFetch` |
| codex 0.153.4 | `exec -` (stdin), `--ephemeral`, `-s read-only` lub pełny sandbox bypass, `-c model_reasoning_effort=…`, tokeny z stderr |
| kimi 0.34.0 | `-p` + `--output-format stream-json` (czyste odpowiedzi), `-m kimi-code/k3` itd.; `-p` nie łączy się z `-y/--auto/--plan`, więc read-only tylko instrukcją w prompcie |
| agy 1.1.27 (zamiast gemini) | `-p`, `--add-dir <cwd>`, `--dangerously-skip-permissions` (inaczej headless odrzuca każde narzędzie), `--mode plan` jako read-only, `--effort` dla bazowych modeli Gemini |
| copilot 0.0.399 | `-p -s --allow-all-tools --allow-all-urls --no-ask-user`, read-only = `--deny-tool write --deny-tool shell` |
| opencode 1.17.6 | `run --dir <cwd> -m provider/model --variant <effort>`, read-only = `--agent plan` |

Katalog modeli (stan na wrzesień 2026): Claude fable/opus/sonnet/haiku; Codex gpt-6-astra, gpt-5.6 sol/terra/luna, gpt-5.5, gpt-5.4-mini; Kimi K3, K3 256k, K2.7; Antigravity gemini-3.1-pro, gemini-3.8/3.7-flash, claude-opus-4-6-thinking, claude-sonnet-4-6, gpt-oss-120b; Copilot i OpenCode z listami z ich CLI. Listy można nadpisać w Settings (JSON, walidowany przed zapisem).

Dwa providerzy są w katalogu, ale na tej maszynie nie działają: Copilot odrzuca każdy model („model is not supported”, przestarzały CLI, `copilot update`), OpenCode ma zepsute auth (401). Obsługa jest gotowa, zaznaczyłam to w notkach w pickerze i w README.

## UI i funkcje

- **Roster zamiast pojedynczego wyboru agenta**: chipy provider · model, stepper ×N (1–6 kopii tego samego agenta), przycisk „⚡ One of each”. Dwupoziomowy picker provider → model z oznaczeniem niezainstalowanych CLI.
- **Effort per agent** (Twoja prośba w trakcie): pigułki effortu w pickerze i select na każdym chipie; poziom widać w tytule karty, np. „Codex · GPT-5.4 Mini (low)”. Kolizja chipów po zmianie effortu scala je.
- **Fan-out**: jeden prompt → wszystkie wpisy rosteru, odpowiedzi w siatce obok siebie, z licznikiem czasu na żywo, tickerem ostatniej linii postępu i statystykami (czas, tokeny, koszt) po zakończeniu.
- **Verify**: modal z wyborem weryfikatorów (osobny roster), podglądem promptu i polem „additional focus”.
- **Consolidate**: po zakończeniu grupy jeden agent scala odpowiedzi według szablonu z Settings.
- **Tryb narzędzi**: segment „Read-only + web” / „Full access” w kompozytorze.
- **Kontekst wątku**: per agent (każdy widzi pytania i tylko własne odpowiedzi), limity tur i znaków w Settings, „+ Thread” jako separator, „Use as context” przypina odpowiedź na początek nowego wątku (przypięty kontekst nigdy nie jest ucinany).
- **Katalog roboczy** z pickerem folderu; agenci startują w nim, więc mogą czytać repo.
- **Trwałość**: historia czatu, roster, katalog, tryb i ustawienia wracają po restarcie; przerwane runy są oznaczane jako „Interrupted”.
- **Drobne**: Stop all, Copy/Save/Verify/Use as context na karcie, Progress log rozwijany, Esc zamyka modale, Enter wysyła.

## Wydajność i token efficiency

- Prompt idzie stdin-em tam, gdzie się da (bez limitu argv, bez cytowania); dla argv-owych CLI limit 30 000 znaków z czytelnym błędem zamiast cichego obcięcia.
- Historia jest per agent i parowana pytanie–odpowiedź, więc modele nie dostają cudzych odpowiedzi ani nieodpowiedzianych pytań; limit tur i znaków (domyślnie 6 / 16 000).
- Claude domyślnie w `--safe-mode` (bez CLAUDE.md, hooków, MCP, skilli) i bez zapisu sesji: neutralny weryfikator, mniej tokenów.
- Renderer: `MessageCard` zmemoizowany, markdown liczony raz per treść, ticker sekundowy trafia tylko do kart w toku, `patch` stanu nie alokuje tablicy, gdy nic się nie zmieniło; stdout nie jest strumieniowany do renderera (tylko ostatnia linia jako ticker).
- stderr ograniczony do 64 KB w pamięci, 4 KB na dysku; historia do 600 wiadomości.

## Bezpieczeństwo i poprawność (po review Opusa)

Osobny agent Opus zrobił przegląd nowego kodu i znalazł 25 punktów; poprawiłam te istotne:

- Blokada nawigacji w oknie i otwieranie linków w przeglądarce systemowej (wcześniej kliknięcie linku w odpowiedzi ładowało obcą stronę z dostępem do mostka `electronAPI`, czyli do spawnowania procesów).
- Markdown renderowany z escapowaniem surowego HTML i tylko linkami http(s)/mailto (poprzedni filtr regexowy przepuszczał `onerror=` bez cudzysłowów); do tego ścisłe CSP w buildzie.
- Read-only faktycznie wymuszany flagami dla Copilota (`--deny-tool write/shell`) i OpenCode (`--agent plan`); dla Kimi jawnie opisane, że to tylko instrukcja w prompcie.
- Anulowanie nie jest już nadpisywane przez późniejsze zdarzenie zakończenia procesu; dodany timeout runu (Settings, domyślnie 15 min).
- Błąd odczytu stanu przy starcie nie nadpisuje już `history.json` pustą listą.
- Poprawne dekodowanie UTF-8 na granicach chunków (`setEncoding`), ANSI usuwane z całego bufora.
- Wykrywanie CLI i `taskkill` asynchroniczne (nie blokują procesu głównego).
- Walidacja override'ów katalogu (zły JSON nie mógł już wysypać aplikacji przy starcie).
- Duplikaty kluczy React w rosterze po zmianie effortu, `historyMaxChars: 0`, `before-quit` sprząta procesy, usunięty martwy kod.

Pominęłam świadomie: limit równoległości (kontrolujesz go rosterem), autoscroll „follow content” (drobiazg).

## Usunięte

- `release/` (408 MB), `dist/`, `dist-electron/` z drzewa; `src/index.css` (zastąpiony `styles.css`); stary `vite.config.ts`; targety nsis/dmg/AppImage.
- Obsługa Gemini CLI (zastąpiona Antigravity), globalny wybór effortu (zastąpiony per agent).

## Co zweryfikowałam

W zbudowanej aplikacji (Electron z remote debugging, sterowanie przez CDP):

- fan-out do Codex (gpt-5.4-mini), Kimi K3, Antigravity gemini-3.8-flash i Claude haiku z katalogiem ustawionym na to repo; agenci czytali pliki i szukali w sieci, statystyki się pokazały;
- kontekst wątku (agenci odnosili się do wcześniejszych odpowiedzi), trwałość po restarcie;
- effort per agent (Codex xhigh/low w tytule karty i w argv), Verify z dwoma weryfikatorami, Consolidate przez Claude haiku (low);
- anulowanie w trakcie, ticker postępu, linki otwierane z `target=_blank`, CSP w dev i w buildzie;
- `npm run typecheck` i `npm run build` czyste.

## Znane ograniczenia i pomysły na dalej

- Copilot i OpenCode wymagają aktualizacji CLI / konfiguracji auth po Twojej stronie.
- Kimi read-only jest „miękkie”. Jeśli Moonshot doda flagę permission mode dla `-p`, wystarczy dodać ją w `buildCommand`.
- Brak strumieniowania treści odpowiedzi (CLI w trybie JSON/final-only oddają całość na końcu); można by włączyć `stream-json` dla Claude i Codex, ale to więcej parsowania za mało zysku przy weryfikacji.
- Możliwe rozszerzenia: eksport grupy do markdown, porównanie „diff” dwóch odpowiedzi, automatyczny łańcuch „odpowiedz → zweryfikuj → skonsoliduj” jednym przyciskiem.

## Addendum (2026-09-07, później tego samego dnia)

Na Twoją prośbę Copilot i OpenCode zostały całkiem usunięte z katalogu i z `buildCommand` (nie używasz ich i w najbliższym czasie nie będziesz). Wpisy w tabelach wyżej zostają jako historia; gdyby kiedyś wróciły, flagi są tam opisane. W kodzie i README zostały cztery providery: Claude, Codex, Kimi, Antigravity.
