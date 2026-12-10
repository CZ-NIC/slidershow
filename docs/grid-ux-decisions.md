# Grid UX – rozhodnutí (2026-12-10)

Výsledek diskuze s Edvardem. Navazuje na větve `enh/grid-clipboard` (cut/paste, undo, značka cíle vložení)
a `enh/grid-section-actions` (klávesové akce pro aktuální sekci, označení sekce, otagování sekce).
Výchozí stav = `main` @ 54906cd.

## Výchozí stav v kódu (pro orientaci)

- Hlavička (ribbon) je zastávkou šipek jen u **prázdné nebo zabalené** sekce
  (`GridController._isRowIsolatedSection`, `getFrameIndexInNextRow`, `getAdjacentFrameOrRibbon`).
  Kurzor na hlavičce = `pasteTarget` (viz `_currentPos`, `_currentSection`).
- Na připnuté hlavičce: Enter = sbalit/rozbalit (`Operation.enter`), Ctrl+↑/↓ = posun sekce
  (`moveSelection` → `moveSectionStep`), Ctrl+V vkládá do sekce.
- Alt+O / Alt+Shift+O = sbalit aktuální sekci / i podsekce (`toggleCurrentSectionCollapse[All]`).
- Přejmenování sekce jen klikem na název (`renameSection`); F2 je globálně „Rename presentation…“ (`operation.js`).
- Obyčejná šipka výběr NERUŠÍ a přenastaví kotvu (`moveCursor`); Shift+šipka/klik výběr NAHRAZUJE
  rozsahem (`extendTo` → `_selectRange` dělá `selection.clear()`). Plain klik výběr ruší (`hud.js`).

## 1) Navigace na hlavičky sekcí – varianta c + d + skok

- **Šipky dál chodí jen po fotkách**; hlavička je zastávka jen u zabalené/prázdné sekce (beze změny).
  Žádné nové zastávky pro ↑/↓ ani ←/→ – nezpomalovat procházení.
- **Alt+PageUp / Alt+PageDown v gridu** = skok na hlavičku předchozí/další sekce (připne ji jako
  `pasteTarget`, odscrolluje). Stejná klávesa jako „Prev/Next section“ v přehrávání, jen v gridu cílí
  na hlavičku. Zahrnout i `<main>` (první zastávka nahoře) a vnořené podsekce v pořadí dokumentu;
  hlavičky skryté v zabaleném předkovi přeskočit (`_isNavHidden`).
- **Na připnuté hlavičce:**
  - Enter = sbalit/rozbalit (už existuje)
  - **F2 = přejmenovat sekci** (inline rename, jako klik na název); na hlavičce `<main>` = přejmenovat prezentaci
  - Ctrl+↑/↓ = posun sekce (už existuje; Alt+↑/↓ NEpřidávat)
  - Ctrl+X / Ctrl+C / Ctrl+V = celá sekce (vyjmout/kopírovat/vložit za cíl) – koordinovat s `enh/grid-clipboard`
  - ↓ / → = vstoupit dovnitř na první viditelný snímek sekce (u zabalené → jako dnes, tj. dál)
  - ←/→ NEsbalují/nerozbalují (neporušit plynulé ←/→ přes zabalené sekce)
- **Na snímku** působí sekční akce na aktuální sekci (`_currentSection`, zvýrazněná hlavička – to dělá
  `enh/grid-section-actions`): Alt+O, a **F2 v gridu na snímku = přejmenovat jeho sekci**
  (snímek přímo v `<main>` → prezentace). F2 mimo grid zůstává „Rename presentation…“.
- Objevitelnost: Alt+PageUp/Down a F2 doplnit do tooltipu hlavičky, nápovědy Alt+? a palette.

## 2) Shift-výběr je aditivní

Problém: po Shift-výběru, obyčejné šipce (výběr zůstane) a dalším Shiftu se první výběr zahodí.
Plain šipka tu výběr neruší, takže „Shift nahrazuje“ ze správců souborů sem nepatří.

- Přidat `selectionBase: Set<number>` – snapshot výběru pořízený **pokaždé, když se nastaví kotva**
  (plain šipka / PageUp/Down v `moveCursor`, Space / Ctrl+Space / Ctrl+klik v `toggleSelect`, vložení – viz 3).
- Shift+šipka / Shift+klik: `selection = base ∪ range(anchor, target)` (filtrované jako dnes).
  Opakovaný Shift od stejné kotvy rozsah natahuje i zmenšuje, `base` se nemění (zmenšení ho neodznačí).
- Plain klik, Esc (vrstva výběru), `clearSelection`, Ctrl+A: vyprázdní i `base`. Po plain kliku se tedy
  Shift+klik chová přesně standardně (Explorer); po Ctrl+kliku jako Explorerův Ctrl+Shift+klik.
- Obyčejná šipka dál výběr nechává. Ctrl+šipka dál posouvá výběr (beze změny).
- Aktualizovat texty: nápověda Alt+? (`operation.js`), `.sel-hint` tooltip (`slidershow.js`), README.
- Test (Playwright): Shift→→, plain →→, Shift→ ⇒ vybrány oba rozsahy; Shift-zmenšení nezasáhne base;
  plain klik + Shift+klik = jen rozsah.

## 3) Výběr po Ctrl+V (`enh/grid-clipboard`) – změna oproti současnému plánu agenta

- Vložené snímky **zůstanou vybrané**, kurzor + kotva na prvním vloženém, `base` = vložená sada.
- **Obyčejná šipka výběr NEruší** (žádná výjimka „jen po vložení“ – byl by to skrytý režim).
  Ruší ho plain klik a Esc, stejně jako všude v gridu.
- Vědomě přijaté riziko: odjetí šipkami a Delete/číslice zasáhne vložené snímky, ne kurzor – stejné jako
  u každého výběru; kryje to viditelný výběr s počtem a undo.
