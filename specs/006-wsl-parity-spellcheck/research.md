# Research: WSL Parity and Commit Message Spell Check

## R1 Sources and fact marks

- Spec inputs: `spec.md` with its Clarifications of 2026-10-21 and 2026-10-22, the 006 recommendations and clarify scans (`scratchpad\f006\recommendations.md`, `scratchpad\f006\clarify.md`), and the user approval of the 006 mockup on 2026-10-22 (https://claude.ai/artifact/WX74LFkBZsAvyvFCPFiRJs, 8 boards, no comment threads; the local source in `scratchpad\f006\canvas\project\` has the same file sizes as the published files).
- The independent plan review of 2026-10-22 and the user decisions of 2026-10-22 (spec Clarifications).
- npm registry, read on 2026-10-22: `hunspell-wasm`, `dictionary-en`, `nspell`, `is-buffer`, `hunspell-asm`, `emscripten-wasm-loader`, `spellchecker-wasm`.
- The `hunspell-wasm` 0.3.0 and `hunspell-asm` 4.0.2 tarballs in `scratchpad\f006-wasm\dl-*` and their extracts in `scratchpad\f006-wasm\x-hw` and `x-ha`.
- Measurements of 2026-10-22 in headless Edge 155.0.4283.62 (V8 15.5.9.7), one dictionary per browser process, in a dedicated worker, with the Chrome DevTools Protocol and a process-tree sampler: `scratchpad\f006-wasm\runs\results.jsonl` (Hunspell, engines `hw` = `hunspell-wasm` and `ha` = `hunspell-asm`), `scratchpad\f006-wasm\runs\csp.jsonl` (the CSP probes), and the nspell baseline `scratchpad\f006-v8\runs\results.jsonl`. The sampler summed `PrivateMemorySize64` of the Edge process tree every 250 ms (`scratchpad\f006-wasm\scripts\driver.mjs:91`).
- Measurements of 2026-10-22 with Bun 1.4.3 in `scratchpad\f006-plan` (`scripts\measure.mjs`, `scripts\seg.mjs`, `scripts\words.mjs`): nspell 2.1.5 and seven dictionaries of the pinned commit, one language per process; the segmenter and the word rules.
- GitHub API and raw.githubusercontent.com, read on 2026-10-22: the head of wooorm/dictionaries, the recursive tree of `8cfea406b505e4d7df52d5a19bce525df98c54ab`, the `package.json` of `en`, `eu`, `et`, and `oc`, the `oc` licence files, the `eu` readme, and the response headers of `dictionaries/en/index.aff`.
- Bun documentation "Fetch" (https://bun.com/docs/runtime/networking/fetch), read on 2026-10-22. It describes the current Bun release, so F1 to F7 repeat each point on Bun 1.4.3.
- Tauri source `tauri-2.12.1/src/manager/mod.rs` in the Cargo registry. `src-tauri/Cargo.lock` resolves `tauri` 2.12.1.
- Git source: the Git 2.56 tree at `scratchpad\gitrepo` (commit a018953), read on 2026-10-22. Line numbers below are Git 2.56.
- Microsoft Learn: `ShellExecuteW` and its remarks on COM initialization.
- Repository code at main 5f82057 (equal to this branch apart from the 006 documents), read through CodeGraph and by line: `src/contracts/{limits,operations,envelope}.ts`, `src/git-service/{git-settings,git-runner,session,operations,log,trust}.ts`, `src/frontend/{commit/CommitTray.tsx,components/action-menu.tsx,state/draft-store.ts,settings/SettingsView.tsx,settings/git/GitSettingsPage.tsx,settings/git/texts.ts,changes/PatchPool.tsx,app/Workbench.tsx,about/AboutDialog.tsx,build/notices.ts,index.css}`, `src-tauri/src/{service,profile,env_sanitize,process_requests,wsl,settings,ipc}.rs`, `src-tauri/{tauri.conf.json,Cargo.toml,Cargo.lock}`, `scripts/windows/measure-ram.ps1`, `tests/git/bun-runner.ts`, `tests/wsl/workbench-wsl.test.ts`, `tests/groups.json`, `tests/groups.ts`, `vite.config.ts`, `package.json`.
- 004 research R20 (spell check) and R21 (open facts, the WSL rows), and the 004 quickstart rows Q8 to Q23.
- Marks: "doc" is a documentation statement. "source" is a Git or library source statement. "code" is this repository. "registry" and "tree" are the 2026-10-22 reads. "measured" is a 2026-10-22 run. "experiment" needs a P0 test, listed in R12. "unverified" has no source and no test yet.

## R2 Spell engine

- Decision: Hunspell through `hunspell-wasm` 0.3.0, in module Web Workers: one check worker and one suggestion worker per loaded language (plan D9). The user chose it on 2026-10-22, after the measurements below. It replaces nspell.
- `hunspell-wasm` facts (registry): 0.3.0 is the last of 7 versions, all published on 2024-10-30 and 2024-10-31 by one author; no dependencies; `type: module`, `main: ./dist/Hunspell.js`, no `exports` map; `license` `(LGPL-2.0 OR GPL-2.0 OR MPL-1.1)`; repository github.com/rotemdan/hunspell-wasm; `gitHead` `8f755ef64e8b047b77b676f9698b3dfa5cb1887d`; integrity `sha512-D7/QLaeekJYYlE37D7KBq5v38vL4tQutTFIUBOUGBl0g9la8OUgfSd8+XbwNPV5uYMHS13umXR9MtdAxStpHJg==` (the downloaded tarball gives the same SHA-512); 34 files, 1,049,352 bytes unpacked. Upkeep: no release since 2024-10-31 (risk recorded; the code is a thin wrapper of Hunspell).
- Tarball facts: `COPYING` (GNU GPL version 2), `COPYING.LESSER` (GNU LGPL version 2.1), `COPYING.MPL` (Mozilla Public License 1.1); the TypeScript wrapper source in `src/` and its build in `dist/`; `docs/Building.md`; `wasm/hunspell.js` (67,406 bytes, the Emscripten loader) and `wasm/hunspell.wasm` (811,567 bytes, SHA-256 `72152324049c9215da17abceb12555b3ef9094c0524327e660f8145aaa9c68e0`). The tarball holds no Hunspell C++ source. `docs/Building.md` builds the module from a clone of the hunspell-wasm repository with Emscripten.
- Licence reading: the `package.json` value names LGPL-2.0, but the shipped `COPYING.LESSER` is LGPL 2.1, and upstream Hunspell names "MPL 1.1/GPL 2.0/LGPL 2.1". Arbareto uses Hunspell under LGPL-2.1, which code under AGPL-3.0-or-later may use (GNU licence list). The LGPL source obligation and the embedding of `hunspell.wasm` in the application bundle are legal readings that stay unverified (plan D18).
- Decision of 2026-10-24 (user; spec Clarifications, plan D18 and O-20): each GitHub release carries one asset with the exact Hunspell sources (hunspell `edb6191`, the rotemdan build files at `8f755ef`, and its Makefile and build steps), and About names the release page of the running version. No release script exists yet. The tag form, the asset name, and the line of a build without a release stay open for the user.
- Renderer packages: 006 adds `hunspell-wasm` (the spell workers) and `dictionary-en` (the `?raw` files of the English worker and the Vite alias) to the renderer packages of 001 research R9. `tests/git/portable-imports.test.ts` lists them in `FRONTEND_PACKAGES` (batch 1 review, item 1). A package cannot load a `src/` module.
- API facts (`src/Hunspell.ts`): `createHunspellFromStrings(affixes, dictionary)` gets the module once per JavaScript realm (`getWasmModule`, a module-level singleton), writes both texts into the Emscripten in-memory file system under random names, calls `_Hunspell_create`, and unlinks the names. A zero handle throws "Failed to create hunspell instance". `testSpelling(word)` calls `_Hunspell_spell`. `getSpellingSuggestions(word)` calls `_Hunspell_suggest`. `dispose()` destroys the handle.
- Loader facts (`wasm/hunspell.js`): `new URL("hunspell.wasm", import.meta.url)` names the module, and `instantiateStreaming` loads it with `fetch`. The loader also reads `wasmBinary` and `instantiateWasm` from its options, but `getWasmModule` passes none. The memory maximum is 2,147,483,648 bytes. So each worker fetches the asset once, and each language worker holds its own WebAssembly memory.
- Measured in Edge 155 (V8 15.5.9.7), engine `hw`, two runs per language. Load is `createHunspellFromStrings`. The peak is the largest sample of the summed private bytes of the Edge process tree minus the baseline before the load. Checks are 1,000 words, about half of them correct. The suggestion is one list for one misspelled word:

| Language | Files (aff + dic) | Load | Peak increase | 1,000 checks | One suggestion list |
|---|---|---|---|---|---|
| en | 554,848 bytes | 63 to 85 ms | 27.5 to 32.4 MiB | 9.2 to 9.9 ms | 20 to 21 ms |
| fr | 1,429,003 bytes | 87 to 146 ms | 29.5 to 34.2 MiB | 16.8 to 18.6 ms | 80 to 85 ms |
| ru | 3,544,427 bytes | 125 to 138 ms | 30.9 MiB | 10.9 to 15.0 ms | 103 to 134 ms |
| he | 5,766,994 bytes | 236 to 245 ms | 49.2 to 64.0 MiB | 8.0 to 8.9 ms | 108 to 112 ms |
| tr | 9,358,006 bytes | 348 to 386 ms | 72.9 to 75.8 MiB | 8.3 to 8.6 ms | 258 to 299 ms |
| uk | 8,696,386 bytes | 348 to 376 ms | 81.3 to 82.5 MiB | 19.8 to 20.5 ms | 208 to 210 ms |

- The nspell baseline in the same browser (`scratchpad\f006-v8`): en 110 ms and 16.8 MiB; de 699 ms and 56.0 MiB; ru 1,989 to 2,111 ms and about 193 MiB; tr 1,224 to 1,273 ms and about 180 MiB; fr 2,849 to 3,147 ms and about 306 to 310 MiB; uk 6,176 to 6,211 ms and about 349 to 351 MiB; he failed with `RangeError: Too many properties to enumerate` after a peak of 685.6 MiB. The Bun 1.4.3 nspell runs of the first plan pass gave the same order (uk 5.5 s and +488.8 MiB RSS; he did not load within 180 s).
- Reading for the plan: every measured language passes 10 s and 256 MiB with Hunspell. A full round of 10,000 words for uk takes about 200 ms (20.5 ms per 1,000), so rounds check only the changed lines (plan D9). A suggestion list takes up to about 300 ms, so suggestions run in their own worker (plan D9). These are browser numbers, not packaged WebView2 numbers, so the packaged gate still decides (plan D3).
- Alternatives considered:
  - nspell 2.1.5 (registry: MIT, last release 2021-01-17, one dependency `is-buffer` 2.0.5, MIT; no push since 2021). It keeps every affixed form in memory (`lib/util/add.js`) and lacks the compound rules. It failed the gate values above for fr and uk and could not load he. Pure JavaScript, so it needs no CSP change. Rejected by the user on 2026-10-22.
  - `hunspell-asm` 4.0.2 (registry: published 2020-02-01; dependencies `emscripten-wasm-loader` `^3.0.3` (3.0.3, MIT, 2019-07-19) and `nanoid` `^2.1.5`; 4.9 MB unpacked). Its MIT `LICENSE` covers only the wrapper. Its readme names "Hunspell: original license", and the tarball holds no Hunspell licence text. The module sits inside the JavaScript, so it needs no asset fetch. Measured (engine `ha`): uk 467 to 508 ms and 83 MiB, tr up to 491 ms per suggestion list.
  - `spellchecker-wasm` 0.4.0 (registry: MIT; a Rust port of SymSpell 6.7.3; 0.4.0 published 2026-10-18 after 0.3.3 of 2020-05-13; 44 files, 19,059,941 bytes unpacked with its frequency dictionary). SymSpell uses word frequency lists, not Hunspell `.aff` and `.dic` files, so it cannot use the wooorm dictionaries.
  - The WebView2 built-in check: its suggestions show only in the native menu, and its result has no fixed oracle (004 R20). Rejected by the user (spec Clarifications).
  - Every WebAssembly option needs `'wasm-unsafe-eval'` in `script-src` (R6).

## R3 Dictionary source and catalog

- Decision: raw.githubusercontent.com at the pinned commit `8cfea406b505e4d7df52d5a19bce525df98c54ab` of wooorm/dictionaries (spec Clarifications). The catalog script records every entry (plan D3). It may read `api.github.com` and `raw.githubusercontent.com` (user decision, 2026-10-22).
- Tree facts (GitHub API, 2026-10-22): the commit is still the head of `main` (2024-09-09T11:38:24Z). The tree holds 92 `dictionaries/<id>/` folders. Each holds `index.aff`, `index.dic`, `index.js`, `package.json`, and `readme.md`. All but `eu` and `et` hold `license`. `oc` holds `license` (980 bytes) and `licence` (1,959 bytes).
- Size gate: el (19,444,263 bytes), el-polyton (16,691,753), ko (13,961,541), mn (17,909,512), and rw (38,239,631) exceed 12 MiB with their licence document. 87 dictionaries pass, 184.4 MiB together. Without `en`, the catalog holds at most 86 entries. The largest passing ones are fy (10,667,730), gl (9,831,463), tr (9,359,092), uk (8,731,528), he (5,767,455), pt (5,458,942), nb (5,367,389), and eu (5,035,696).
- IDs (tree): bg br ca ca-valencia cs cy da de de-AT de-CH el el-polyton en en-AU en-CA en-GB en-ZA eo es es-AR es-BO es-CL es-CO es-CR es-CU es-DO es-EC es-GT es-HN es-MX es-NI es-PA es-PE es-PH es-PR es-PY es-SV es-US es-UY es-VE et eu fa fo fr fur fy ga gd gl he hr hu hy hyw ia ie is it ka ko la lb lt ltg lv mk mn nb nds ne nl nn oc pl pt pt-PT ro ru rw sk sl sr sr-Latn sv sv-FI tk tlh tlh-Latn tr uk vi.
- `oc` licence files (raw, 2026-10-22): both hold the same GPL-2.0-or-later grant of the Occitan word list. `license` names the copyright years 2006-2017, and `licence` names 2006-2020. The user decided on 2026-10-22 that both are licence documents.
- Licence values (`package.json` `license`, 2026-10-22): `en` `(MIT AND BSD)`, `eu` `GPL-2.0`, `et` `LGPL-2.1`, `oc` `GPL-2.0`. `(MIT AND BSD)` is no valid SPDX expression, and `GPL-2.0` is a deprecated SPDX ID, so the rows show the values as given (spec FR-015). The `eu` readme states "Dictionary and affix file: GPL-2.0. Rest: MIT". The board sample "GPL-2.0 OR LGPL-2.1" for Basque is sample data.
- Licence examples (wooorm readme, spec Design notes): uk GPL-3.0, de GPL-2.0 OR GPL-3.0, fr MPL-2.0, es GPL-3.0 OR LGPL-3.0 OR MPL-1.1, pl GPL-3.0 OR LGPL-3.0 OR MPL-2.0, ru BSD-3-Clause, cs GPL-2.0 only, he AGPL-3.0.
- `en` equality: `dictionary-en` 4.0.0 holds `index.aff` 3,086 bytes, `index.dic` 551,762 bytes, and `license` 15,731 bytes, the sizes of the pinned `dictionaries/en` (tree, 004 R20). The contract test of plan D3 also compares the SHA-256 values.
- `dictionary-en` facts (registry): version 4.0.0, published 2023-11-03, the last release; `(MIT AND BSD)`; no dependencies; ESM only, `exports: "./index.js"`, and `index.js` reads its files with `node:fs/promises` (004 R20). So the renderer imports the two files with `?raw` through a Vite alias.
- Encoding: every dictionary declares `SET UTF-8` (spec, clarify scan). NFC: unverified. The early gate report records `aff === aff.normalize("NFC")` and the same for `dic` per language (F13). The catalog holds no NFC field. The language fixture applies NFC to each fixture word, as the product does. So a dictionary that is not in NFC fails its fixture when NFC changes one of its fixture words (data-model §16).
- Names: `Intl.DisplayNames("en", {type: "language"})` at script time, with a reviewed override table for IDs that it returns unchanged (plan D3). The JSON stores the names.
- Legal reading: a run-time download from upstream at the user's request means that the Arbareto release distributes no third-party dictionary except English. This reading is unverified (spec Assumptions).
- Alternatives considered: the LibreOffice dictionaries (several use non-UTF-8 `SET`); the npm tarballs (need tar and gzip parsing); jsDelivr (another host, the user chose GitHub raw).

## R4 Download in the service

- Decision: Bun `fetch` in the service with the options of plan D4, and no proxy (user decision, 2026-10-22). No new dependency. The shell gets no TLS code (constitution II).
- `Content-Encoding` fact (2026-10-22): `GET https://raw.githubusercontent.com/wooorm/dictionaries/8cfea406…/dictionaries/en/index.aff` with the default Bun request headers answered 200, `Content-Encoding: gzip`, `Content-Length: 1003`, and `Content-Type: text/plain; charset=utf-8`. The file holds 3,086 bytes. So the byte bound counts the decoded body, and `Content-Length` decides nothing.
- Bun docs facts (2026-10-22):
  - Without a `proxy` option, Bun reads `HTTP_PROXY`, `HTTPS_PROXY`, and `ALL_PROXY` in upper or lower case for each request, and `NO_PROXY`. An explicit `proxy` value, `false` included, replaces the environment.
  - `redirect: "manual"` lets the caller see the redirect response.
  - A connection failure rejects with a `TypeError` whose `code` is the socket error (`ECONNREFUSED`, `ECONNRESET`, `ETIMEDOUT`, `ENOTFOUND`). A TLS validation failure with `rejectUnauthorized` true or unset fails the request.
  - `tls` takes `rejectUnauthorized` and `ca`. `decompress` defaults to true for gzip, deflate, brotli, and zstd. `AbortController` cancels a request.
- Environment facts (code): the shell removes `NODE_USE_SYSTEM_CA` from the service (`env_sanitize.rs:7-40`), so Bun uses its bundled roots. It keeps `NODE_EXTRA_CA_CERTS` and `NODE_TLS_REJECT_UNAUTHORIZED`. So plan D4 passes `proxy: false`, `tls.ca`, and `tls.rejectUnauthorized` explicitly (O-11, O-12).
- Status rules: only 200 succeeds (spec FR-016). 300 to 399 is a redirect, also to the same host. 404 and 429 have their own texts. Every other status names its number. The run's own flags decide Cancel and the deadline, not an error object or its message.
- Integrity: the catalog SHA-256 decides every kept byte, so a TLS failure can only refuse a download, never change a kept file.
- Alternatives considered: a WinHTTP download in the shell (it would use the Windows proxy and certificate store, which the user declined, and adds native code); `redirect: "error"` (Bun then rejects with an error, and only its text would tell a redirect from a transport failure); `HTTPS_PROXY` support (the first plan pass; the user dropped it on 2026-10-22).

## R5 Dictionary folder and install

- Decision: `<launch directory>/dictionaries/<id>/` with `entry.json`, a staging folder, one removal, and one rename (plan D5).
- The service starts in the launch directory (`service.rs:229-242` spawns it with `current_dir: &self.launch_directory`). The launch directory is `app_local_data_dir()` of the identifier `io.github.auric.arbareto`, or `<ARBARETO_PROFILE_ROOT>/data` (`service.rs:108-113`, `profile.rs:22-29`). So the folder follows `ARBARETO_PROFILE_ROOT` (spec Assumptions). The board sample path under `AppData/Roaming` is sample data.
- The service already opens, renames, and unlinks files (`index-lock.ts:8`) and makes temporary folders (`history-search.ts:320`). So a service write to the app-owned folder follows an existing pattern, and no private request is needed.
- Chunk cost: each `readDictionary` call hashes the requested file whole. An 8.5 MB `index.dic` needs 9 calls of 1 MiB. Bun hashes SHA-256 natively (`Bun.CryptoHasher`). The P4 test records the time of a full 12 MiB load (unverified until it runs).
- Frame facts (code): the pipe frame holds 16 MiB (`limits.ts:13`). 12 MiB of base64 takes 16 MiB, so one response cannot hold a whole file. The 1 MiB chunk takes 1,398,104 base64 bytes.
- Alternatives considered: a retained load with a `loadId` (keeps up to 36 MiB in the service and needs lifetime rules); the Tauri asset protocol (gives the renderer file access, which spec FR-027 forbids); rename of each file into place (a crash can leave a language with mixed files); a rename of the old folder before the swap (the plan review removed it as unneeded: the reconcile cleans a crash leftover either way).

## R6 Words, marks, and the worker CSP

- Decision: `Intl.Segmenter("und", {granularity: "word"})` with `isWordLike`, plus the FR-003 token rules of data-model §11; an `aria-hidden` mirror behind the textarea (plan D8); rounds over changed lines (plan D9).
- Measured on 2026-10-22, Bun 1.4.3: a 65,540-byte text of 9,364 word-like segments segmented in 2.6 ms, and in 2.5 ms with NFC. The segments of "don't follow-up v1.2.3 user@host snake_case ‘quoted’ привіт" are `don't`, `follow`, `up`, `v1.2.3`, `user`, `host`, `snake_case`, `quoted`, `привіт`. So the FR-003 whitespace token rule, not the segmenter, removes `v1.2.3`, `user@host`, and `snake_case`.
- The vector table of data-model §11 gave exactly the listed words with these rules in Bun 1.4.3 on 2026-10-22 (`scripts\words.mjs`). Extra checks of that run: "it's a ‘quoted’ word, (paren) end" gives `it's`, `a`, `quoted`, `word`, `paren`, `end`; the Main board message gives `Add`, `a`, `kubectl`, `check`, `to`, `the`, `deploy`, `script`, `See`, `in`, `and`, `the`, `notes`, `at`.
- Line locality: UAX #29 breaks before and after a line feed (WB3a, WB3b), and the token rules split at White_Space, which holds U+000A. So the words of one line never depend on another line, and a round of the changed lines gives the same words as a round of the whole text.
- Locale: the fixed locale `"und"` keeps the system locale of WebView2 out. ICU adds dictionary breaks for Thai, Lao, Khmer, Myanmar, and CJK text beyond UAX #29 (unverified per ICU version). The contract vectors stay in scripts whose breaks UAX #29 fixes (Latin, Cyrillic, Hebrew).
- NFC and upper case: `String.prototype.normalize("NFC")` and `String.prototype.toUpperCase()` are the Unicode algorithms of the engine. Bun and WebView2 can ship different Unicode versions, which changes results only for code points that one version lacks (unverified).
- Decision of 2026-10-24 (user, after the batch 1 review; spec Clarifications, plan O-19): each language checks only the words of its Unicode Script, and a word gets a mark when every responsible language refuses it. Facts behind it: with the `uk` files, Hunspell accepts every fixed Latin negative word (R13, `latinAccepted=5/5`), so the any-accepts rule let every English typo pass with English and Ukrainian. The Script property is a Unicode algorithm, not a language guess. The catalog value comes from the §16 fixture Script, and `Intl.Locale(id).maximize().script` names the same Script for all 86 IDs in Bun 1.4.4 (2026-10-24, code point compare of both values).
- Mirror: the existing textarea (`CommitTray.tsx:300-321`) has `spellCheck={false}`, the code font, `px-2 py-1`, a border, and the column guide as its background (`MessageGuide.tsx:27-34`). The mirror takes the same box without the border (plan D8). Its marks are spans without bidi isolation, so the bidi layout stays the textarea layout.
- Undo: `document.execCommand("insertText")` keeps the browser undo stack in Chromium editable fields (unverified in WebView2 until N2). `setRangeText` and a `value` write clear it.
- Menu points: the `contextmenu` point inside a mark span client rect is a layout fact. The caret offset of `selectionStart` decides the keyboard case. So no caret behavior of a right-click decides anything.
- CSP probes in Edge 155 (`csp.jsonl`), with the app CSP of `tauri.conf.json`:
  - The CSP on the page only: `WebAssembly.compile` in the page throws "violates the following Content Security policy directive because 'unsafe-eval' is not an allowed source of script … "script-src 'self'"". A worker without a CSP compiles the module and fetches its asset with status 200.
  - The CSP on the page and on the worker script: the worker compile throws the same error, and the asset fetch fails with "TypeError: Failed to fetch", because `connect-src` holds only `ipc: http://ipc.localhost`.
  - The CSP with `'wasm-unsafe-eval'` on both: the compile works in the page and in the worker. The asset fetch still fails under that `connect-src`. `hunspell-asm`, whose module sits inside its JavaScript, initializes; `hunspell-wasm` does not.
  - So `script-src` needs `'wasm-unsafe-eval'`, and `connect-src` needs the app origin `'self'` once a worker has the CSP.
- Tauri fact: Tauri 2.12.1 sets the CSP header only when the asset path ends with `.html` (`tauri-2.12.1/src/manager/mod.rs:422-439`). A dedicated worker takes the CSP of its own script response, so the app workers run without a CSP today. The plan does not rely on that and puts both sources into the CSP (plan D9, contract Δ7).
- The renderer already runs the Pierre diff pool as module workers from `?worker&url` (`PatchPool.tsx:4,10`). The spell workers use the same form. N1 confirms the workers, the CSP, and the asset fetch in the package.
- Asset build: the loader names its module with `new URL("hunspell.wasm", import.meta.url)` inside `node_modules`. Whether the Vite 8 build emits the file as an asset with a hashed name beside the worker chunk is unverified until F14.

## R7 Personal word list storage

- Decision: the IndexedDB database `arbareto-spelling` with one record `{word}` per word (plan D10). The user chose the profile storage (spec Clarifications).
- `arbareto-drafts` opens version 1 with one store (`draft-store.ts:24-38`). A new store there needs a version change and an upgrade path. A second database needs neither.
- With `ARBARETO_PROFILE_ROOT`, WebView2 keeps the data in `<root>/webview2` (`profile.rs:22-29`).
- The `add` call refuses an existing key with `ConstraintError` (IndexedDB), so Add never overwrites a record.

## R8 Language selection setting

- Decision: the shell setting `spelling` in `settings.json`, answered by `readSyncSettings` and `setSpelling` (plan D11), because spec FR-009 asks that Arbareto keep it "as it keeps the Pull default".
- The Pull default and the switch choice are shell settings (`settings.rs:45-59`, `:116-121`). `setSwitchChoice` is shell-only and answers the `readSyncSettings` result (004 contract Δ3, Δ14). `SettingsView.tsx:125-170` renders those app pages.
- The shell parses contract JSON at build time with `include_str!` (`git_env.rs:24`, `wsl.rs:85`), so it can check language IDs against the catalog.
- Alternative considered: the renderer `localStorage` beside `arbareto.preferences.v1` (`preferences.ts:23`). It needs no Rust change, but a cleared WebView2 profile resets it, and the spec names the Pull default form (plan O-10).

## R9 WSL Global save

- Decision: run the two fixed `config` arrays in the distro with `-C /` (plan D13).
- Git source facts (Git 2.56):
  - `repo_create_tempfile_mode` calls `adjust_shared_perm` on each new temporary file (tempfile.c:135-152). A configuration write holds `<file>.lock` through it (config.c:3067).
  - `adjust_shared_perm` returns at once when `repo_settings_get_shared_repository` is 0, which is `PERM_UMASK` (path.c:762-768).
  - `repo_settings_get_shared_repository` reads `core.sharedrepository` with `repo_config_get_value` (repo-settings.c:196-208). Outside a repository, that configuration holds only the global and system files.
  - `calc_shared_perm` with an octal value such as 0660 gives exactly that mode (path.c:739-759).
  - So a write in a repository with `core.sharedRepository=0660` creates the global file with mode 0660, and a write from `/` creates it with `0666 & ~umask`. A global `core.sharedRepository` still applies outside a repository, as in a terminal. The Git 2.55 source is not read. The SC-005 case checks it on Git 2.55 by experiment.
- Shell facts (code): `Kind::GlobalConfig` refuses every WSL Git today (`process_requests.rs:1902-1916`). `Kind::Clone` builds the WSL target with `wsl::wsl_program()`, no identity, and `/` (`process_requests.rs:1874-1884`). `wsl.rs:509-519` refuses a directory that does not start with `/` and adds `-C <directory>` after `--no-lazy-fetch`. `global_config_fits` admits only the listing and the two writes (`process_requests.rs:3720-3739`, `git-runner.ts:313-318`).
- Service facts (code): the precheck refuses a WSL Global save (`git-settings.ts:214-216`). `saveFiles` sets `files.global` null for WSL (`git-settings.ts:155-158`). The run writes Global keys in the `globalConfig` context (`git-settings.ts:243-245`).
- Renderer facts (code): `KeyRow` locks a scope whose file is null (`GitSettingsPage.tsx:358-366`). `scopeFile` shows `TEXTS.noGlobalFile` (`GitSettingsPage.tsx:215-220`, `texts.ts:64`).
- File naming: in the product, `git var GIT_CONFIG_GLOBAL` prints two lines, and the choice needs an `access(R_OK)` check inside the distro. The double forwards `GIT_CONFIG_GLOBAL`, so it prints one line. No naming rule can be tested through the double (user decision of 2026-10-21). So the view names no file on WSL.
- `HOME`: `wsl.exe` sets `HOME` from the distro user and ignores a `HOME` in `WSLENV` (`bun-runner.ts:116-118`, 004 R21). F10 checks it under the wrapper.
- `GIT_CONFIG_GLOBAL` on WSL: the shell keeps `WSLENV` empty (`wsl.rs:123-133`), so only the distro can set it. Whether a distro sets it for `wsl.exe` processes is unverified.
- XDG global file: through the double, `GIT_CONFIG_GLOBAL` wins over the XDG file (git-config(1) `--global`). So the 004 Q21 XDG case cannot run on WSL and stays unverified.

## R10 WSL parity rows

- The rows come from 004 R21 "Not covered yet on WSL": Q8, Q9, Q10, Q11, Q13, Q15, Q16, Q20, Q22, Q23, plus the Q21 Global saves and Add worktree through the service.
- Double facts (code): `resolveTarget` refuses a WSL `globalConfig` and a WSL `worktreeAdd` (`bun-runner.ts:601-616`). `destinationFacts` refuses a WSL `worktreeAdd` binding (`bun-runner.ts:1349-1358`). The shell has the WSL `worktreeAdd` target and the `wslFiles` mode `destination` (`process_requests.rs:1920-1935`, `wsl.rs:1480-1505`).
- `tests/wsl/workbench-wsl.test.ts` is in `tests/groups.json` `serial` already. Its last full run took 1,302 s (004 R21).
- Risk: `wslParts` of the UNC root for `/` (`bun-runner.ts:164-168`) maps `\\wsl.localhost\<distro>` to `/`. A UNC form with a trailing separator must give the same path (unverified until WP4 tests it).
- Q11 needs a bare remote in the owned distro folder. It is unverified until it runs. The Q23 host line needs no SSH server: it comes from `submodule.<name>.url`, and no process reaches the host. T034 verified it on WSL.

## R11 Licence link

- Decision: the shell-only operation `openLicenceLink {language}`, with the URL from the embedded catalog and `ShellExecuteW` on a dedicated COM thread (plan D12).
- The renderer has no link opener today. No `opener` plugin and no `href` exist in `src/frontend` (code). A plain link would navigate the WebView2 window away from the application.
- `ShellExecuteW` returns a value above 32 on success. Its remarks ask the caller to initialize COM before the call, because the call can delegate to Shell extensions that COM activates, and they name `COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE` (Microsoft Learn). The `windows` crate features `Win32_UI_Shell` and `Win32_System_Com` are already in `Cargo.toml`.
- Alternative considered: `tauri-plugin-opener`. It adds a crate, a JS API, and a capability scope by URL pattern. The scope cannot bind a URL to a catalog entry, and the renderer would send the URL.

## R12 Open facts (P0 list)

Each F fact runs on Windows with Bun 1.4.3, with local servers on 127.0.0.1 only, in `tests/git/dictionary-facts.test.ts`, except F9 to F11 (WSL tests), F12 and F13 (the early gate report), F14 (a throwaway Vite build in `tests/gate/wasm-asset.test.ts`, and again on the package `dist/`), and F16 (a source lookup). N1 and N2 run first on `bun run dev`, then in the package. Each records the observed versions.

- F1: `fetch(url, {redirect: "manual"})` against a local server that answers 301, 302, 303, 307, and 308 gives a response with that status and does not follow it.
- F2: with `proxy: false` and `HTTP_PROXY`, `HTTPS_PROXY`, and `ALL_PROXY` set to a local counting proxy, the request goes to the local target directly, and the counter stays 0.
- F3: a local TLS server with a test CA that the test makes at run time with the openssl of the selected Git (no committed key; a capability skip without openssl). In a child process with `NODE_EXTRA_CA_CERTS` set to that CA, `tls: {ca: tls.rootCertificates}` makes the request fail, and a request without `tls` succeeds. With `NODE_TLS_REJECT_UNAUTHORIZED=0`, `rejectUnauthorized: true` still fails an unknown certificate.
- F4: a local server sends a gzip body. The stream yields decoded bytes, and a cancel after N + 1 bytes ends the read without reading the rest.
- F5: an abort during a body read rejects the pending read, and the run's own flag tells Cancel from the deadline.
- F6: a closed local port rejects with a `TypeError` that carries `code`. The service maps every such rejection to `transport` without reading its message.
- F7: `rm(path, {recursive: true})` on a folder that holds a junction and a symbolic link to an outside folder removes the links and keeps the outside files. `rename` of a folder to a new name in the same parent succeeds on NTFS.
- F8: `Intl.Segmenter("und", {granularity: "word"})` gives the data-model §11 vectors in Bun 1.4.3. N8 repeats them in WebView2.
- F9: on Ubuntu-26.04 Git 2.55, a Global save through the double with `-C /` in a repository with `core.sharedRepository=0660` creates the global file with `0666 & ~umask`, and the control mutation gives 0660 (SC-005).
- F10: `HOME` is set for a process that `wsl.exe` starts through the wrapper in mode `integrate`.
- F11: `git var GIT_CONFIG_GLOBAL` through the double prints the owned global file.
- F12: per cached catalog language, in one Bun process each: the Hunspell load time, the RSS increase, and the fixture result (the early report of gate step 2).
- F13: per cached catalog language: `index.aff` and `index.dic` equal their NFC form.
- F14: `bun run build` emits `hunspell.wasm` as an asset with the SHA-256 of R2, and the built spell worker names it through `new URL(…, import.meta.url)`.
- F15: `createHunspellFromStrings` runs under Bun 1.4.3 (the loader's Node path reads the module from the package folder). If it fails, the early report gives no fixture result, and the packaged gate alone decides step 2.
- F16: the tree of github.com/rotemdan/hunspell-wasm at `8f755ef64e8b047b77b676f9698b3dfa5cb1887d` (read through `api.github.com`): whether it holds the Hunspell C++ source or a submodule commit of github.com/hunspell/hunspell, the Hunspell version, and the build files that make `wasm/hunspell.wasm`. The result decides the D18 source link text.
- N1: in the package, the spell workers start under the CSP with `'wasm-unsafe-eval'` and `connect-src 'self'`, fetch `hunspell.wasm` from the app origin, and load English from the `?raw` chunk.
- N2: in the package, `execCommand("insertText")` in the React-controlled textarea replaces the word, fires one `input` event, and one Ctrl+Z through live input restores the word.
- N3: in the package, Shift+F10 and the Menu key with the caret in a marked word open the spelling menu. Elsewhere, the built-in menu with Cut, Copy, Paste, and Select all opens. A right-click on a mark opens the spelling menu (live input, the T082 harness).
- N4: in the package, at 100%, 150%, and 225% text scale, the UI Automation `TextPattern` bounding rectangle of each marked word equals the client rect of its mirror span within 1 device pixel. For the Persian word, each of the four edges differs by less than 2 device pixels. A right-to-left edge is the sum of two character offsets, and Chromium rounds each offset to a whole pixel (measured maximum 1.13).
- N5: in the package, a Japanese IME composition shows no mark, and after it ends, the marks equal the marks of the same text typed without the IME. Without an installed Japanese IME, a capability skip records it as unverified.
- N6: in a Windows Sandbox with `<Networking>Disable</Networking>`, US1 passes in the package, and Download shows the `transport` text and keeps no file. Without Windows Sandbox, a capability skip records it as unverified.
- N7: in the package, per cached catalog language, the packaged gate of plan D3: the load time, the WebView2 private bytes increase with both workers, and the fixture count, 3 runs each.
- N8: in the package, the data-model §11 vectors give the same §11 words from the segments of the WebView2 worker as in Bun. The raw segments differ by design (R13 "T041 first packaged run").

Unverified points (they stay unverified until their test runs):
- The explicit `tls.ca` against `NODE_EXTRA_CA_CERTS` (F3).
- The `hunspell.wasm` asset in the Vite build (F14), and `hunspell-wasm` under Bun (F15).
- The packaged load time and memory of each language (N7), and so the final catalog size.
- One undo step through `insertText` in WebView2 (N2).
- The IME case without an installed Japanese IME (N5), and the offline run without Windows Sandbox (N6).
- The packaged WSL Global save. No test runs it, by design (spec FR-025).
- The XDG global file on WSL (R9) and the Q11 force note on WSL (R10). T034 verified the Q23 host line on WSL.
- `GIT_CONFIG_GLOBAL` set by a distro for `wsl.exe` processes (R9).
- ICU dictionary word breaks for Thai, Lao, Khmer, Myanmar, and CJK text (R6).
- Whether the hunspell-wasm repository at `8f755ef` holds the Hunspell sources and the build files of `hunspell.wasm`, and which Hunspell version it builds (F16, plan D18).
- The legal readings of a run-time download (R3) and of the LGPL-2.1 use of `hunspell.wasm` inside the application bundle (R2).
- The NFC state of each catalog dictionary (F13).

## R13 Results

The results of F1 to F16 and N1 to N8 go here when WP1, WP4, WP5, and WP8 run them. The packaged gate records each run of each language here: the date, the build, the WebView2 runtime version, the baseline, the peak, the increase, the load time, and the fixture count.

Measurements before the tests (2026-10-22): the R2 tables (Edge 155, Hunspell and nspell; Bun 1.4.3, nspell), the R6 CSP probes, and the R6 segmentation time.

### WP1 (batch 0, 2026-10-24, Windows 11 10.0.26300, Bun 1.4.4, Vite 8.3.2)

The facts ran under Bun 1.4.4, not 1.4.3: main moved to Bun 1.4.4 (T390) before WP1.

Package review (T003, constitution VIII):
- `hunspell-wasm` 0.3.0: `package.json` licence `(LGPL-2.0 OR GPL-2.0 OR MPL-1.1)`. The installed package holds `COPYING`, `COPYING.LESSER`, and `COPYING.MPL`. No dependencies. The `bun.lock` integrity is `sha512-D7/QLaeekJYYlE37D7KBq5v38vL4tQutTFIUBOUGBl0g9la8OUgfSd8+XbwNPV5uYMHS13umXR9MtdAxStpHJg==`, the reviewed value. `wasm/hunspell.wasm` has the SHA-256 `72152324049c9215da17abceb12555b3ef9094c0524327e660f8145aaa9c68e0`. Upkeep: no release since 2024-10-31 (R2).
- `dictionary-en` 4.0.0: licence `(MIT AND BSD)`. No dependencies. The `bun.lock` integrity is `sha512-3NHnE1uq33ZE/CIwaZ6gqxa4BnglHnxeAcTM0GJ7cmtRGcvX9InMK/IqLtYcUMFCUpUNgybH+DzkqdgAo3F1zg==`. `index.aff`, `index.dic`, and `license` (3,086, 551,762, and 15,731 bytes) equal the pinned `dictionaries/en` files in size and SHA-256 (catalog script check). Upkeep: no release since 2023-11-03 (R3).
- `bun run build:notices` puts the three `hunspell-wasm` texts, the D18 note, and the full `dictionary-en` `license` text into the inventory.

Licence facts of the batch 0 review (2026-10-24). These are facts only. The legal reading stays open for the user.
- LGPL 2.1 §4 covers the object code of the Library itself. It asks that the source comes with the object code, or that the source is offered "from the same place".
- The `hunspell-wasm` note names the source used: `rotemdan/hunspell-wasm` commit `8f755ef` (`lib/hunspell/`, `Makefile`). The 30 files of `lib/hunspell/` equal `src/hunspell/` of `hunspell/hunspell` commit `edb619100791110d3e34f09ec35392ad327c1135` (F16).
- The emsdk version is not recorded (`docs/Building.md` names emsdk `latest`). So a byte-equal rebuild of `hunspell.wasm` stays unverified.
- Open: `hunspell.wasm` and `hunspell.js` hold Emscripten runtime parts, and the inventory has no notice for them yet. The Emscripten repository (main branch, read through DeepWiki on 2026-10-24, not pinned to a version) names these licences: Emscripten itself MIT or University of Illinois/NCSA (`LICENSE`); musl MIT (`system/lib/libc/musl/COPYRIGHT`); libc++, libc++abi, and compiler-rt the LLVM licence (`LICENSE.TXT` in each folder). The emsdk version is unknown, so the linked parts and their licence texts at that version are not verified.

Catalog (T007): `bun scripts/dictionary-catalog.ts` wrote 86 entries from the pinned commit, before the gate step 2 report. Gate step 1 left out el-polyton (16,691,753 bytes), el (19,444,263), ko (13,961,541), mn (17,909,512), and rw (38,239,631). `--offline` wrote the same bytes (SHA-256 `bcb12e49247f7f15e5e5230c7f3eed36f2a3bc5133251cae2b99ee83d7400cb6`). The script checks each download against the Git blob ID of the tree. `Intl.DisplayNames` in Bun 1.4.4 returns the ID itself only for `hyw`. The override table names it "Western Armenian", the ISO 639-3 reference name.

Facts (mark, then the observation line):
- F1 holds. `OBSERVATION T004: F1 statuses=301,302,303,307,308 targetHits=0 bun=1.4.4`
- F2 holds. The control request without `proxy` went through the proxy, so the child read the variables for 127.0.0.1. `OBSERVATION T004: F2 direct="target" control="proxy" proxyConnections=1 bun=1.4.4`
- F3 holds. So O-12 stays: `tls.ca` is `tls.rootCertificates`, and the shell does not remove `NODE_EXTRA_CA_CERTS`. `OBSERVATION T004: F3 extraCa.roots={"ok":false,"name":"TypeError","code":"UNABLE_TO_VERIFY_LEAF_SIGNATURE"} extraCa.plain={"ok":true,"status":200} rejectUnauthorized0.strict={"ok":false,"name":"TypeError","code":"UNABLE_TO_VERIFY_LEAF_SIGNATURE"} bun=1.4.4`
- F4 holds. `OBSERVATION T004: F4 received=262144 N=65536 prefixEqual=true gzipBytes=55770 sentAtCancel=16384 bun=1.4.4`
- F5 holds. Both aborts reject the pending read with `AbortError`, so only the run flag tells Cancel from the deadline. `OBSERVATION T004: F5 cancel={"outcome":"rejected AbortError","flag":"cancel"} deadline={"outcome":"rejected AbortError","flag":"deadline"} bun=1.4.4`
- F6 holds. `OBSERVATION T004: F6 typeError=true name=TypeError code=ECONNREFUSED bun=1.4.4`
- F7 holds. `OBSERVATION T004: F7 symlink=created folderGone=true outsideKept=true rename=true bun=1.4.4`
- F15 holds under Bun 1.4.4. `OBSERVATION T004: F15 receive=true recieve=false bun=1.4.4`
- F14 holds. The worker build emits one `.wasm` asset with the reviewed SHA-256. The name sits in the loader chunk that the worker chunk imports, as `new URL("/assets/hunspell-<hash>.wasm", "" + import.meta.url)`. Vite replaces the Node imports `fs/promises` and `module` of the package with its browser stub. The first run found that the app bundle check (`src/frontend/highlight/guard.ts`) refused every `.wasm` file. `OBSERVATION T005: F14 exit=0 wasm=["assets/hunspell-B7u9vk2r.wasm"] sha256=["72152324049c9215da17abceb12555b3ef9094c0524327e660f8145aaa9c68e0"] newUrl=["assets/hunspell-B2QpINDD.js"] appGuard=["WebAssembly file: assets/hunspell-B7u9vk2r.wasm"] vite=8.3.2 bun=1.4.4`
- F16 holds. The tree of github.com/rotemdan/hunspell-wasm at `8f755ef64e8b047b77b676f9698b3dfa5cb1887d` (api.github.com, not truncated, 57 items) holds the Hunspell C++ source as plain files in `lib/hunspell/` (30 files), not as a submodule. Each of the 30 Git blob IDs equals the blob of `src/hunspell/` at github.com/hunspell/hunspell commit `edb619100791110d3e34f09ec35392ad327c1135` (2023-11-03). That commit comes after v1.7.2: v1.7.2 differs in 13 of the 30 files. `lib/hunspell/Makefile.am` names `libhunspell-1.7`. The build files are `Makefile` (`emcc -O3` over the 10 `.cxx` files, `MODULARIZE`, `EXPORT_ES6`) and `docs/Building.md` (emsdk `latest`). The Emscripten version is not recorded, so a byte-equal rebuild stays unverified. The Git blob IDs of `wasm/hunspell.wasm` (`5bf6977e915bfa17073e53ed99aace4a5b9c01c5`) and `wasm/hunspell.js` (`cd0a65985aa2f952e5e460a8ea121dd6b9183981`) at that commit equal the installed files. So the D18 note text stays.

Early gate report (T008, F12 and F13), with the data-model §16 rule of 2026-10-24 (Hunspell `edb6191` line, flag, `AF`, and homonym rules; refusing flags; no phrase lines; negative words in the script of the language): `bun test tests/gate/dictionary-gate.test.ts` with the cache ran one Bun child per cached catalog language. A Bun time decides nothing (spec SC-002). Marks:
- F12 fails for `tlh` only: `OBSERVATION T008: tlh fixture refused: no-positive-words positives=0 bun=1.4.4`. Each of the 4,592 `tlh` stems holds only Private Use code points (General_Category `Co`, the pIqaD script), so no stem is one §11 word, and the fixture has no positive evidence. `scripts/dictionary-gate.json` holds this failure, and the catalog now has 85 entries (offline rebuild, SHA-256 `1c634c0bf7ce9d0974c4ce2a8210e95676e3a966075db301d83ebe8b9898f6b0`).
- F12 holds for the other 86 languages (85 entries and `en`): each loaded within 60 s (largest load 1,391 ms, `eu`; largest RSS increase 86.6 MiB, `fy`), and the fixture gave 0 failures. `hu`, `ia`, and `tk`, which failed under the first rule, pass now.
- Script values: Latin 75, Cyrillic 5, Armenian 2, Arabic 1, Devanagari 1, Georgian 1, and Hebrew 1. `fr`, `sv`, and `sv-FI` also list Greek letter names (`α/r`, `Δt/L'D'Q'`), so the rule takes the Script value with the most letters.
- `uk` behavior (a product question, not a gate failure): with the `uk` files, Hunspell accepts each of the 5 fixed Latin negative words (`latinAccepted=5/5`), and also `hello`, `x`, and `Qzx`. It refuses the Cyrillic negative words. So when en and uk are both selected, the merge rule of plan D9 accepts every English typo. Every other language gives `latinAccepted=0/5`.
- F13: `index.aff` and `index.dic` are in NFC for 81 of the 86 languages. Not in NFC: `fr` (both), `ia` (both), `gl` (`index.dic`), `oc` (`index.dic`), and `fa` (`index.aff`).
- Fixture size: 76 languages have 200 positive words, 9 have 199, and `hu` has 197 (data-model §16: a step without an eligible stem at or after its line gives no word).
- F3 after the change to run-time certificates (no committed key; openssl `C:\Program Files\Git\usr\bin\openssl.exe` from the selected Git) holds again with the same observation. F14 with the changed bundle check gives `appGuard=[]`: `OBSERVATION T005: F14 exit=0 wasm=["assets/hunspell-B7u9vk2r.wasm"] sha256=["72152324049c9215da17abceb12555b3ef9094c0524327e660f8145aaa9c68e0"] newUrl=["assets/hunspell-B2QpINDD.js"] appGuard=[] vite=8.3.2 bun=1.4.4`
- The bundle check (`src/frontend/highlight/guard.ts`) tests each emitted asset with bytes for the WebAssembly magic `00 61 73 6D` at offset 0. The file name does not count. An asset with the magic passes only when its bytes have the SHA-256 of the reviewed `hunspell.wasm`.

```
OBSERVATION T008: en load=133 rss=22.2 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: hy load=193 rss=30.7 nfc=true/true fixture=0/0 positives=200 script=Armenian latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: en-AU load=128 rss=22.4 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: de-AT load=237 rss=51.4 nfc=true/true fixture=0/0 positives=199 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: eu load=1391 rss=36.6 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: br load=226 rss=37.9 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: en-GB load=132 rss=22.5 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: bg load=237 rss=52.4 nfc=true/true fixture=0/0 positives=200 script=Cyrillic latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: en-CA load=135 rss=24.2 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: ca load=363 rss=63.0 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: ca-valencia load=368 rss=66.7 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: hr load=289 rss=56.0 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: cs load=395 rss=70.3 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: da load=400 rss=67.2 nfc=true/true fixture=0/0 positives=199 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: nl load=196 rss=33.1 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: en-ZA load=281 rss=54.8 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: eo load=129 rss=21.1 nfc=true/true fixture=0/0 positives=199 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: et load=407 rss=79.4 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: pt-PT load=336 rss=61.0 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: fo load=348 rss=69.0 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: fr load=319 rss=56.5 nfc=false/false fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: fur load=204 rss=48.9 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: gl load=540 rss=74.1 nfc=true/false fixture=0/0 positives=199 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: ka load=351 rss=65.3 nfc=true/true fixture=0/0 positives=200 script=Georgian latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: de load=225 rss=55.6 nfc=true/true fixture=0/0 positives=199 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: he load=445 rss=71.9 nfc=true/true fixture=0/0 positives=200 script=Hebrew latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: hu load=425 rss=70.7 nfc=true/true fixture=0/0 positives=197 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: is load=408 rss=68.0 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: ia load=224 rss=49.6 nfc=false/false fixture=0/0 positives=199 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: ie load=93 rss=19.7 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: ga load=173 rss=26.2 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: it load=312 rss=55.6 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: tlh-Latn load=80 rss=16.2 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: ltg load=262 rss=54.8 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: la load=357 rss=63.0 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: lv load=329 rss=60.8 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: lt load=316 rss=55.0 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: nds load=84 rss=17.9 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: lb load=358 rss=60.4 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: mk load=327 rss=62.3 nfc=true/true fixture=0/0 positives=200 script=Cyrillic latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: es-MX load=296 rss=58.4 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: ne load=290 rss=54.1 nfc=true/true fixture=0/0 positives=199 script=Devanagari latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: nb load=361 rss=67.6 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: nn load=296 rss=62.2 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: oc load=254 rss=55.7 nfc=true/false fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: fa load=165 rss=31.5 nfc=false/true fixture=0/0 positives=200 script=Arabic latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: pl load=421 rss=72.5 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: pt load=529 rss=73.4 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: ro load=348 rss=63.7 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: ru load=353 rss=63.6 nfc=true/true fixture=0/0 positives=200 script=Cyrillic latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: gd load=183 rss=31.7 nfc=true/true fixture=0/0 positives=199 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: sr load=200 rss=36.4 nfc=true/true fixture=0/0 positives=200 script=Cyrillic latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: sr-Latn load=178 rss=33.3 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: sk load=372 rss=70.2 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: sl load=204 rss=37.5 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: es load=299 rss=57.6 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: es-AR load=296 rss=56.8 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: es-BO load=300 rss=57.7 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: es-CL load=314 rss=54.6 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: es-CO load=308 rss=53.4 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: es-CR load=309 rss=57.3 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: es-CU load=304 rss=55.0 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: es-DO load=304 rss=53.4 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: es-EC load=298 rss=58.2 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: es-SV load=298 rss=57.8 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: es-GT load=301 rss=57.1 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: es-HN load=310 rss=57.2 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: es-NI load=301 rss=58.6 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: es-PA load=311 rss=56.9 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: es-PY load=309 rss=57.2 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: es-PE load=301 rss=57.1 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: es-PH load=310 rss=57.4 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: es-PR load=300 rss=55.5 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: es-US load=303 rss=55.4 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: es-UY load=300 rss=53.1 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: es-VE load=292 rss=58.1 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: sv load=269 rss=59.2 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: sv-FI load=266 rss=59.0 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: de-CH load=222 rss=54.9 nfc=true/true fixture=0/0 positives=199 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: tr load=514 rss=73.7 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: tk load=304 rss=55.2 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: uk load=548 rss=84.7 nfc=true/true fixture=0/0 positives=200 script=Cyrillic latinAccepted=5/5 bun=1.4.4
OBSERVATION T008: vi load=59 rss=16.2 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: cy load=136 rss=23.6 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: hyw load=298 rss=57.9 nfc=true/true fixture=0/0 positives=200 script=Armenian latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: fy load=678 rss=86.6 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: tlh fixture refused: no-positive-words positives=0 bun=1.4.4
```

### Batch 0 verification (T014), 2026-10-24

Run in `C:\Projects\arbareto-l3` on `006-wsl-parity-spellcheck` at 9b96efe, Windows 11 10.0.26300, Bun 1.4.4, Vite 8.3.5, Git 2.56.0.windows.2.
- `bun install --frozen-lockfile`, `bun run build`, `bun run typecheck`, `bun run export:schemas --check`, and `cargo check --locked --manifest-path src-tauri/Cargo.toml`: exit 0.
- `bun run test:contracts`: exit 0, 5,046 pass, 37 skip, 0 fail, 5,083 tests in 104 files.
- `bun test tests/gate` with the cache: exit 0, 90 pass, 0 fail, 90 tests in 2 files.
- `bun run test:all`: exit 0, 122 min. Parallel group: 6,849 pass, 44 skip, 0 fail, 6,893 tests in 198 files. Serial group: 621 pass, 10 skip, 0 fail, 631 tests in 31 files.
- Every `ORIGIN` line is under `C:\Projects\arbareto-l3`: 302 in the contract run, 4 in the gate run, 1,908 in the full run. The 8 `GLOBAL_ORIGIN` lines of the full run name the owned fixture global file. All 88 `GIT_CORE` lines name one Git.
- Skips: the skip list holds no new skip.
- Kernel pool from 04:44 to 07:25: paged 2,463 to 4,648 MiB, nonpaged 1,419 to 1,851 MiB. During `test:all`, the lowest free memory was 12,720 MB, and the Bun processes of the run peaked at 4,944 MB private.
- The cargo test `ipc::tests::each_contract_operation_has_its_handler_and_its_grant` did not run. T014 runs `cargo check` only, and the test stays red until T015.
- Control mutations, each red, then undone with the original SHA-256 and green: (1) `:` dropped from the skip set of `spell-words.ts`: the `std::vector` vector of `tests/contracts/spell-words.test.ts` failed (46 pass, 1 fail), then 47 of 47 passed. (2) The URL check of `dictionaries.ts` accepted any commit: the URL case of `tests/contracts/dictionary-catalog.test.ts` failed (14 pass, 1 fail), then 15 of 15 passed.

Facts of the run (mark, then the observation line). Every fact holds again. The facts need no change to contracts/operations.md or plan.md.
- F1 holds. `OBSERVATION T004: F1 statuses=301,302,303,307,308 targetHits=0 bun=1.4.4`
- F2 holds. `OBSERVATION T004: F2 direct="target" control="proxy" proxyConnections=1 bun=1.4.4`
- F3 holds. `OBSERVATION T004: F3 extraCa.roots={"ok":false,"name":"TypeError","code":"UNABLE_TO_VERIFY_LEAF_SIGNATURE"} extraCa.plain={"ok":true,"status":200} rejectUnauthorized0.strict={"ok":false,"name":"TypeError","code":"UNABLE_TO_VERIFY_LEAF_SIGNATURE"} bun=1.4.4`
- F4 holds. `OBSERVATION T004: F4 received=262144 N=65536 prefixEqual=true gzipBytes=55770 sentAtCancel=16384 bun=1.4.4`
- F5 holds. `OBSERVATION T004: F5 cancel={"outcome":"rejected AbortError","flag":"cancel"} deadline={"outcome":"rejected AbortError","flag":"deadline"} bun=1.4.4`
- F6 holds. `OBSERVATION T004: F6 typeError=true name=TypeError code=ECONNREFUSED bun=1.4.4`
- F7 holds. `OBSERVATION T004: F7 symlink=created folderGone=true outsideKept=true rename=true bun=1.4.4`
- F15 holds. `OBSERVATION T004: F15 receive=true recieve=false bun=1.4.4`
- F14 holds. Vite 8.3.5 gives the same `.wasm` asset name and SHA-256, and a new loader chunk name. `OBSERVATION T005: F14 exit=0 wasm=["assets/hunspell-B7u9vk2r.wasm"] sha256=["72152324049c9215da17abceb12555b3ef9094c0524327e660f8145aaa9c68e0"] newUrl=["assets/hunspell-BwNx6ahT.js"] appGuard=[] vite=8.3.5 bun=1.4.4`
- F12 holds for each of the 86 languages (85 entries and `en`): each loaded within 60 s (largest load 1,414 ms, `eu`; largest RSS increase 84.6 MiB, `uk`), and the fixture gave 0 failures. `tlh` is out of the catalog (`scripts/dictionary-gate.json`), so no line names it.
- F13 gives the WP1 result again: not in NFC are `fr` (both), `ia` (both), `gl` (`index.dic`), `oc` (`index.dic`), and `fa` (`index.aff`).
- Script values, fixture sizes, and the `uk` behavior equal the WP1 report: Latin 75, Cyrillic 5, Armenian 2, Arabic 1, Devanagari 1, Georgian 1, and Hebrew 1; 76 languages with 200 positive words, 9 with 199, and `hu` with 197; only `uk` gives `latinAccepted=5/5`.

```
OBSERVATION T008: en load=219 rss=19.3 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: hy load=200 rss=30.9 nfc=true/true fixture=0/0 positives=200 script=Armenian latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: en-AU load=134 rss=22.7 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: de-AT load=262 rss=55.0 nfc=true/true fixture=0/0 positives=199 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: eu load=1414 rss=36.8 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: br load=234 rss=37.0 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: en-GB load=134 rss=23.7 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: bg load=231 rss=52.7 nfc=true/true fixture=0/0 positives=200 script=Cyrillic latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: en-CA load=131 rss=24.3 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: ca load=365 rss=66.8 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: ca-valencia load=412 rss=63.8 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: hr load=294 rss=58.9 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: cs load=412 rss=76.5 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: da load=385 rss=68.0 nfc=true/true fixture=0/0 positives=199 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: nl load=200 rss=33.1 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: en-ZA load=298 rss=53.0 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: eo load=124 rss=22.5 nfc=true/true fixture=0/0 positives=199 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: et load=418 rss=79.4 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: pt-PT load=315 rss=63.1 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: fo load=346 rss=56.8 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: fr load=322 rss=53.9 nfc=false/false fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: fur load=204 rss=48.9 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: gl load=549 rss=75.5 nfc=true/false fixture=0/0 positives=199 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: ka load=347 rss=64.4 nfc=true/true fixture=0/0 positives=200 script=Georgian latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: de load=236 rss=53.5 nfc=true/true fixture=0/0 positives=199 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: he load=444 rss=76.8 nfc=true/true fixture=0/0 positives=200 script=Hebrew latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: hu load=423 rss=65.5 nfc=true/true fixture=0/0 positives=197 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: is load=403 rss=62.0 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: ia load=235 rss=49.5 nfc=false/false fixture=0/0 positives=199 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: ie load=93 rss=18.6 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: ga load=180 rss=27.7 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: it load=319 rss=58.1 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: tlh-Latn load=78 rss=16.4 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: ltg load=259 rss=46.4 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: la load=384 rss=67.2 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: lv load=330 rss=60.6 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: lt load=307 rss=54.6 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: nds load=86 rss=17.9 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: lb load=354 rss=72.2 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: mk load=330 rss=61.6 nfc=true/true fixture=0/0 positives=200 script=Cyrillic latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: es-MX load=306 rss=56.7 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: ne load=306 rss=56.8 nfc=true/true fixture=0/0 positives=199 script=Devanagari latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: nb load=362 rss=73.6 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: nn load=300 rss=62.2 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: oc load=258 rss=55.7 nfc=true/false fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: fa load=164 rss=30.2 nfc=false/true fixture=0/0 positives=200 script=Arabic latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: pl load=431 rss=73.7 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: pt load=535 rss=79.6 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: ro load=344 rss=62.8 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: ru load=348 rss=66.2 nfc=true/true fixture=0/0 positives=200 script=Cyrillic latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: gd load=179 rss=30.1 nfc=true/true fixture=0/0 positives=199 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: sr load=194 rss=36.3 nfc=true/true fixture=0/0 positives=200 script=Cyrillic latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: sr-Latn load=175 rss=30.3 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: sk load=391 rss=68.4 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: sl load=210 rss=36.6 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: es load=309 rss=55.3 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: es-AR load=299 rss=56.5 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: es-BO load=301 rss=58.3 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: es-CL load=301 rss=56.9 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: es-CO load=305 rss=55.2 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: es-CR load=305 rss=53.8 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: es-CU load=302 rss=57.7 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: es-DO load=294 rss=56.5 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: es-EC load=301 rss=53.2 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: es-SV load=322 rss=51.8 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: es-GT load=316 rss=53.4 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: es-HN load=309 rss=56.7 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: es-NI load=308 rss=57.8 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: es-PA load=307 rss=53.4 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: es-PY load=308 rss=57.3 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: es-PE load=301 rss=57.0 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: es-PH load=306 rss=61.4 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: es-PR load=302 rss=57.7 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: es-US load=307 rss=54.5 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: es-UY load=307 rss=52.6 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: es-VE load=300 rss=58.1 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: sv load=261 rss=59.9 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: sv-FI load=267 rss=60.8 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: de-CH load=237 rss=52.0 nfc=true/true fixture=0/0 positives=199 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: tr load=532 rss=80.1 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: tk load=333 rss=56.4 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: uk load=569 rss=84.6 nfc=true/true fixture=0/0 positives=200 script=Cyrillic latinAccepted=5/5 bun=1.4.4
OBSERVATION T008: vi load=60 rss=16.0 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: cy load=141 rss=25.5 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: hyw load=302 rss=58.6 nfc=true/true fixture=0/0 positives=200 script=Armenian latinAccepted=0/5 bun=1.4.4
OBSERVATION T008: fy load=667 rss=73.2 nfc=true/true fixture=0/0 positives=200 script=Latin latinAccepted=0/5 bun=1.4.4
```

### Batch 0 review, 2026-10-24

Independent batch 0 review, reviewer agent, read-only, on 9623d6f (`git diff a843682 9623d6f`). Skills: `ponytail-review`, and a manual correctness, security, licence, heuristics, and constitution review. `web-design-guidelines` did not run, because the diff has no markup. Verdict: no data-loss or security bug, and no heuristic. Resolution: f30c440 fixes items 1, 2, and 4 to 8.
- Medium: the `.wasm` bundle check decided by file name (`endsWith(".wasm")`). Fix: each asset with bytes is tested for the WebAssembly magic `00 61 73 6D`, and an asset with the magic must have the SHA-256 of the reviewed `hunspell.wasm`.
- Medium: the `listDictionaries` `removed` list had no bound (constitution III). Fix: at most `DICTIONARY_CATALOG_ENTRIES` (92) notices and a required `more` count, with vectors at and above the bound.
- Medium: the cargo ipc grant test stays red until T015. Fix: T014 names the exception.
- Low-medium: `PENDING_COMMANDS` was a silent skip list. Fix: an assert turns it red when T015 adds the commands.
- Low: the Hunspell note named no exact source. Fix: the note names rotemdan `8f755ef` and hunspell `edb6191`, and R13 records the LGPL 2.1 §4 facts and the open Emscripten notices.
- Low: the catalog script used tree paths before it checked them. Fix: it checks `LanguageId` and the file names before any file access.
- Low: `SPELLING_SUGGESTIONS = 5` had two copies. Fix: a test compares the `spell-words.ts` value with `limits.ts`.
- Low: the gate comment did not state the exact Script rule. Fix: the comment names the rule and the tie refusal.
- Also fixed: the catalog script imported `DICTIONARY_LANGUAGE_BYTES` from its old module and stopped at start.
- The review found the Script-based negative rule of data-model §16 exact: Unicode Script counts, typed refusals, and Hunspell `testSpelling` as the authority.

### WP6 early facts (T028), 2026-10-24, `bun run dev`, WebView2 Edg/155.0.4283.62

- The run used a scratch `ARBARETO_PROFILE_ROOT`, UI Automation patterns for the boot and the folder picker, and CDP for the page. It sent no OS input. The app ended by WM_CLOSE to its main window, and the Job of `bun run dev` ended by PID.
- The T017 CSP had not landed. So the run used the 2026-10-24 CSP of `tauri.conf.json` (`script-src 'self'`, `connect-src ipc: http://ipc.localhost`). N1 under the T017 CSP stays open for WP8 (T041).
- N1 holds under that CSP. The worker script response and the `hunspell.wasm` response carried no `Content-Security-Policy` header (research R6, Tauri sets it only on `.html`). CDP showed no `ContentSecurityPolicyIssue` and no `security` log entry. `OBSERVATION T028: N1 pass worker=assets/spell-worker-1TeTnzR1.js wasm=assets/hunspell-B7u9vk2r.wasm status=200 marks=["recieve"] chip="Spelling: English" cspIssues=0 webview2=155.0.4283.62`
- N2 holds. The probe key ran `setSelectionRange` and `document.execCommand("insertText", false, "receive")`, which returned true with one `input` event. One Ctrl+Z (CDP `Input.dispatchKeyEvent` with the `undo` command) restored "recieve". `OBSERVATION T028: N2 pass insertText=true inputs=1 undo=restored webview2=155.0.4283.62`
- Deviation: T028 names `tests/windows/inject.ts` for the keys. The batch preamble forbids OS input in app runs, so CDP sent the keys. A CDP key runs no native key binding, so the Ctrl+Z named the `undo` command. The native Ctrl+Z path stays for WP8 (Q8).

### Batch 1 review, 2026-10-24

Independent batch 1 review, reviewer agent, read-only, on 823c26f8 (the merges of WP3, WP5, and WP6). Skills: `ponytail-review`, `web-design-guidelines`, `arbareto-ux`, `vercel-react-best-practices`, and a manual correctness, security, licence, heuristics, and constitution review. The reviewer ran no tests. Verdicts: WP3 merge as is (only low items). WP5 fix first: the log byte count. WP6 fix first: the portable imports, the stale composition merge, and the worker leak. No user data is at risk: every write goes to the app data folder, and downloads and imports check the size and SHA-256 before the staging write. Resolution: WP9 (T047 to T052) fixes items 1 to 13 and adds the two user decisions of 2026-10-24.
- High (1): `tests/git/portable-imports.test.ts` failed on WP6. `store.ts` imported `dictionaries.json`, and the spell worker imported `hunspell-wasm` and `dictionary-en`. Fix: both packages join `FRONTEND_PACKAGES` (R2 "Renderer packages"), and `isLeafContract` admits an existing `src/contracts/*.json`.
- High (2): a check reply could merge at stale offsets after a text change during an IME composition. Fix: a text change that starts no round drops the running round and sets the next round to every line (plan D8 "IME", data-model §13).
- Medium (3): a dictionary operation logged no byte `count`. Fix: `registry.apply` takes `count`, and the dictionary run passes the bytes received, written, or returned (plan D2 "Logs", contract Δ7).
- Medium (4): a Workbench remount leaked the engine and its workers. Fix: Workbench disposes an engine that it made.
- Low (5): the reconcile removed every name that starts with `.staging-` (a file-name heuristic). Fix: only `^\.staging-<catalog id>-[0-9a-f]{32}$` goes (data-model §3).
- Low (6): a failed rename of a reinstall lost the working install. Fix: the old folder moves aside, the new one moves into place, and the old one goes; a failed move back restores it (plan D5).
- Low (7): plan D8 let the count show for text above 64 KiB that no round checked. Fix: plan D8 now hides the count there, as the code does.
- Low (8): no renderer build step parsed the catalog. Fix: the `buildStart` hook `catalogCheck` of `vite.config.ts`.
- Low (9): about 100 kB of catalog JSON sat in the main renderer chunk. Fix: the spelling store loads the catalog with a dynamic `import()` at the first editor show.
- Low (10): the shell and the schema use different number rules. Fix: the catalog test checks the `JSON.stringify(value, null, 2)` form, which has no exponent.
- Low (11): a throw in `listDictionaries` gave an unhandled rejection, so the operation never ended. Fix: the fallback refusal `changed` (contract Δ3, the `ListDictionariesRefusal` schema).
- Known item (12): `network-sites.test.ts` used `Bun.build` with minify. Fix: `sync.ts` renames its local `fetch` to `fetchResult`, and the test counts with `Bun.Transpiler`, as `portable-imports.test.ts` does.
- Known item (13): the Remove "held file" case used a spy. Fix: a Windows case where a child `pwsh` holds `index.dic` with `FileShare.Read`. The result is `remove` with the folder. `OBSERVATION T048: files after a held Remove: ["index.dic","license"]`: the recursive removal deleted `entry.json` and `index.aff` before it failed, so the row then shows `changed`. The contract gap text changed to this fact.
- Suspicions that stay open (not verified): the WebView2 Menu key may still send `contextmenu` after a cancelled keydown (Q8 and T149 class, WP8); a stuck UNC read during an import may hold the run lock; the forced-colors focus ring may be invisible on the commit editor wrapper; `Uint8Array.fromBase64` may be faster than `atob` in Edge 155; the mirror copies 24 style properties on each input.

### WP9 (T047 to T052), 2026-10-24, Windows 11 10.0.26300, Bun 1.4.4, Vite 8.3.5

Run in `C:\Projects\arbareto-l7` from 823c26f8, before any commit. Every `ORIGIN` line is under this checkout.
- Catalog: `bun scripts/dictionary-catalog.ts --offline` with the cache added only the 86 `script` lines (Latin 75 with `bundled`, Cyrillic 5, Armenian 2, Arabic 1, Devanagari 1, Georgian 1, Hebrew 1), SHA-256 `ad5930a66b2a5ea56f4df3965ab6f8d6db19e2869c3c7ce5ef446bc822885af3`. For each of the 86 IDs, `new Intl.Locale(id).maximize().script` names the same code points as the catalog value, so the test needs no reviewed difference.
- Failing first: the Script, merge, Q10, partial-round, composition, suggestion, About, network-site, portable-import, and dispose cases failed (12 fail and 3 load errors in 8 files). The old shell refused the new catalog (6 cargo tests panicked at `settings.rs:173`). With the new schema, the reconcile, reinstall, log count, and list fallback cases failed (4 of 28). The list refusal case of `spelling-contract.test.ts` failed (1 of 23). The held-file case passed at once: the code already gave `remove`, and the case now proves the row state.
- Control mutations, each red, then undone with the original SHA-256: (1) `mergeMarks` takes every loaded language as responsible: 8 cases of `spell-words.test.ts` and `spelling-editor.test.tsx` failed. (2) `setText` keeps the running round: the composition case failed (1 of 45). (3) The reconcile removes every `.staging-` name: the reconcile case failed (1 of 28).
- Main renderer chunk (`bun run build:frontend`): `index-*.js` 995.65 kB (gzip 305.43 kB) before, 924.24 kB (gzip 290.39 kB) after. The catalog is its own chunk `dictionaries-*.js`, 73.67 kB (gzip 13.22 kB). The build ran the `catalogCheck` hook.
- Checks: `bun run typecheck` and `bun run export:schemas --check` exit 0. `bun test ./tests/contracts ./tests/git/portable-imports.test.ts ./tests/git/dictionaries.test.ts`: 5,199 pass, 37 skip, 0 fail in 109 files, 310 `ORIGIN` lines. `cargo test --locked --manifest-path src-tauri/Cargo.toml`: 573 passed, 0 failed, 4 ignored.
- `bun test tests/gate/dictionary-gate.test.ts` with the cache: 174 pass, 0 fail. Each of the 86 T008 languages holds the Script of its fixture, and each of the 85 T023 lines gives `download=ready import=ready fixture=0/0`. `OBSERVATION T008: uk load=674 rss=70.8 nfc=true/true fixture=0/0 positives=200 script=Cyrillic latinAccepted=5/5 bun=1.4.4`: with the per-script check, the `uk` worker no longer checks Latin words.

### Batch 2 review, 2026-10-25

Independent batch 2 review, reviewer agent, read-only, on 4d4ba72a (the merges of WP4 and WP7).
- High (1): `written` of a Global save named the stale key and later keys that Git never wrote. Fix on main: `written` counts only the keys whose step ran. The Q22 case of `workbench-wsl-settings.test.ts` now expects `written` `["user.name"]` with `stale` `user.email`.
- Medium (2): Remove of the last personal word moved focus to the page. Fix: focus goes to the count line (T055).
- Medium (3): the not-ready reason had no tooltip. Fix: the checkbox tooltip shows the reason, and `aria-describedby` stays (T055).
- Medium (4): the own import showed "Not downloaded" with active actions. Fix: "Importing…" with no actions (T055).
- Medium (5): `workbench-wsl.test.ts` ran about 44 minutes. Fix: four files and a shared harness (T056).
- Low (6): the `gitForm` double kept `.` and `..` and accepted U+F000 to U+F0FF segments. Fix: it folds and refuses as `wsl::linux_path` (T055).
- Low (7), (8): docs. The Q23 host line on WSL is verified by T034. Data-model §18 moves the running run to the store.
- Low (9): the import failure states follow the DictionaryFailures board, not data-model §4. User decision 2026-10-27: the board form stays (data-model).
- User decision on item 9, 2026-10-27: the DictionaryFailures board is the authority. A failed import keeps the row state, such as "Not downloaded", and shows its text in the message row. English always shows "Bundled", with the load text under it. Data-model §4 and plan.md D16 now state this (T065). The user also accepted the five proposed D17 texts as final.
- Low (10): the main renderer chunk was 1,032.67 kB. Fix: `SettingsView` loads through `lazy()` (T055).
- Low (11): forced colors. Fix: the knob and the focus bar use CanvasText, and an unavailable checkbox keeps full opacity, so the GrayText rule of `index.css` shows (T055).

### T055 and T056, 2026-10-25, Windows 11 10.0.26300, Ubuntu-26.04, Git 2.55.0 in the distro

- Main renderer chunk (`bun run build:frontend`): `index-*.js` 1,032.67 kB (gzip 322.52 kB) before, 609.99 kB (gzip 188.81 kB) after. `SettingsView-*.js` is its own chunk of 61.23 kB (gzip 18.72 kB).
- WSL file times, each file alone with `ARBARETO_WSL_DISTRO=Ubuntu-26.04`: `workbench-wsl-facts.test.ts` 330 s (27 pass), `workbench-wsl-branches.test.ts` 740 s (12 pass), `workbench-wsl-staging.test.ts` 599 s (12 pass), `workbench-wsl-settings.test.ts` 799 s (13 pass, 1 fail). The sum is 2,468 s. No file passes 30 minutes.
- The one fail is the Q22 stale case: `written` still holds `user.email`, because the item 1 fix is not yet merged from main into 006.

### Batch 1 and batch 2 verification (T030, T039), 2026-10-25, Windows 11 10.0.26300, build 06daf1a0

- The run used its own worktree at 06daf1a0, alone on the host. The logs are in local scratch. All 299 `ORIGIN` lines of `test:all` are under that checkout.
- T031 (WP4 report, read again on f34e3c35): `src-tauri/src/wsl.rs` and `src/contracts/wsl-process.json` hold no `wslFiles` mode `append`, and `tests/wsl/` holds no `fileAppend` block. So no 005 follow-up is necessary.
- WSL files, each alone with `ARBARETO_WSL_DISTRO=Ubuntu-26.04`: facts 27 pass (337 s), branches 12 pass (745 s), staging 12 pass (603 s), settings 14 pass (821 s), 0 fail.
- `bun install --frozen-lockfile`, `bun run build`, `bun run typecheck`, `bun run export:schemas --check`, `cargo check --locked`, and `bun run build:service` exit 0. `cargo test --locked`: 606 passed, 0 failed, 9 ignored. `bun run test:all` exit 0: 8,543 pass, 55 skip, 0 fail in 262 files.
- `bun run test:windows` exit 1: 145 pass, 13 skip, 3 fail. The installed app was the main build `0.1.0 4bd1d043…`, and the checkout held no 006 packaged test yet. The 3 fails are the 005 cases Q6 (SC-002), Q21 (SC-005), and Q32 (SC-009 and 004 SC-007).
- T030 control mutations, each red, then undone with the original SHA-256 and green: (1) status 301 accepted: the T019 status rule case failed (27 of 28), then 28 of 28 passed. (2) `proxy: false` dropped: the T019 request option case failed (27 of 28), then 28 of 28 passed. (3) a round merges at the first reply: the data-model §13 partial-round case failed (44 of 45), then 45 of 45 passed. (4) the WSL `globalConfig` target with a repository folder: the cargo case `a_wsl_global_config_run_binds_no_identity_and_runs_at_the_distro_root_in_the_mode_of_its_array` failed, then passed.
- T039 control mutations, each red, then undone and green: (1) the plan.md D14 control: the double runs the Global write with the `cwd` of the registered repository, not the distro root. The Q22 mode case failed with mode 660 against 644 (13 of 14), then 14 of 14 passed. (2) Global locked again on WSL in `GitSettingsPage.tsx`: the T036 editable case failed (49 of 50), then 50 of 50 passed.
- Observations of T032 and T034 (Ubuntu-26.04, Git 2.55.0). T034 printed no `unverified` row.

```text
OBSERVATION T032: unverified XDG global file through the double
OBSERVATION T032: unverified save without HOME
OBSERVATION T032: F10_HOME_set_under_the_wrapper_in_mode_integrate expected=true observed=true match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T032: F9_global_file_mode_of_a_save_from_/_with_core.sharedRepository=0660 expected="644" observed="644" match=true git=2.55.0@Ubuntu-26.04
```

- Board comparison (frontend agent, `bun run dev` at 06daf1a0, scratch `ARBARETO_PROFILE_ROOT`, 1280x800 at scale 1, forced colors by CDP emulation). The 45 screenshots are in local scratch. The agent compared the Main, SpellingEdges, SpellingPage, DictionaryFailures, LicenceView, ForcedColors, and Light boards live.
- Board result, app bugs: six items. T057 fixes all six: the key menu focus after the suggestions, the forced-colors menu edge, the forced-colors focused item fill, the unavailable checkbox opacity, the not-ready reason at the limit, and the folder font.
- Board result, boards older than the plan: the app-setting note sits under the heading row (O-9). The SpellingPage and SpellingEdges "[text TBD]" notes have their D17 texts. The 64 KiB cell shows no marks and no count (D8). One licence shows at a time (D16). Download uses no proxy.
- Board result, accepted differences: the 004 house styles (filled ghost buttons, inverse tooltips, the Divider border of unavailable Move buttons, the link underline on hover, the Git scope bar). Sample data (86 against 87 languages, Ukrainian 8.73 MB against 8.69 MB, 3 Hunspell suggestions for "recieve" against 5). The chip sits after "Commit message" with the same 12 px gap. The forced-colors progress bar goes, and the "Downloading <n>%" text stays (D16).
- Board result, plan gaps for the user: the text of a Changed language that also fails to load, a preview that names a failed language, the shared name of the two Occitan licence regions, and the compact Spelling page layout.
- Not compared: the WslGlobal board. The board agent could not open a WSL repository in the dev app. The later investigation found the cause: the native WSL Git approval dialog stayed unanswered, and CDP cannot see it. A WSL repository opens in the dev app and in the package. The WslGlobal comparison still waits for a rerun that answers the dialog through UI Automation. The agent checked the FR-020 header in code only. The download failures, the catalog notices, the `more` notice, and `busy` were compared by text against D17 in code. About has no board.

### WP8 preparation (T040, T041, T042, T044), 2026-10-25, Windows 11 10.0.26300, Bun 1.4.4

- T040: `scripts/windows/measure-ram.ps1` takes `-Json` and `-IntervalMs <n>`. With `-Json`, each sample is one line `{timeMs, rootPid, processes, webView2PrivateBytes, totalPrivateBytes}`. `timeMs` is Unix milliseconds (UTC), the clock of `Date.now`. `webView2PrivateBytes` is the sum of `PrivateMemorySize64` of the `msedgewebview2.exe` processes of the tree, and `totalPrivateBytes` is that sum for every process of the tree. Each sample reads the process table again with the same tree rule. With `-IntervalMs`, the next sample starts n ms after the start of the last one, until the caller ends the process. A negative value exits 1.
- T040 hand check: the dispatch forbids a run against the user's app, so the check ran on an own tree: a `powershell.exe` root with two `ping.exe` children and their `conhost.exe` processes (6 processes). The text output of the old and the new script had the same lines with each number masked, under PowerShell 7 and Windows PowerShell 5.1. `-Json` once gave `{"timeMs":1792951971555,"rootPid":16540,"processes":6,"webView2PrivateBytes":0,"totalPrivateBytes":75374592}` under both engines. `-Json -IntervalMs 250` for 2.6 s gave 8 lines with gaps of 357, 244, 235, 264, 225, 264, and 236 ms. The first gap includes the PowerShell start. The tree has no WebView2 process, so `webView2PrivateBytes` is 0 there. The value against the package comes with T043.
- T041 and T042: `tests/windows/spelling-packaged.test.ts` and `tests/windows/spelling-perf.test.ts` share `tests/windows/spelling-app.ts`. Each file decides once if the installed package is a 006 batch 3 build. It starts the package with an own profile, reads the boot view `Build` value (contract `buildIdentity`: `<version> <commit>[-dirty]`), and stops it. Then Git decides: `git rev-parse --verify --quiet <commit>^{commit}` must exit 0, and `git ls-tree -z --name-only <commit> -- tests/windows/spelling-packaged.test.ts` must print that path with a NUL. Otherwise each case skips with `not-006-build`. Another running Arbareto gives `another-instance` and starts no probe. A package built from a dirty tree counts by its commit.
- T041 and T042 against the installed `main` build: `BUILD 0.1.0 4bd1d0439a16cf5e1d7d540d3a8e57705b45f61a`, `SKIP installed app: not-006-build: the build commit 4bd1d0439a16cf5e1d7d540d3a8e57705b45f61a has no tests/windows/spelling-packaged.test.ts`. The packaged file gave 0 pass, 9 skip, 0 fail. The perf file gave 0 pass, 5 skip, 0 fail. Every helper `ORIGIN` line is under this checkout; the installed executable line names the package.
- T041 capability skips that stay unverified: N5 (`japanese-ime`; with an IME, `ime-driver`, because no harness of `tests/windows` drives an IME composition), N6 outside Windows Sandbox (`windows-sandbox`; inside, the tester sets `ARBARETO_TEST_SANDBOX=1`), N4 at each text scale other than the current one (`text-scale-<n>`, read from `TextScaleFactor`; the test does not change the user setting), the N4 Hebrew line without the cache, the US2 keyboard run in the package (`owned-distro-global`, spec FR-025), and the live N2 and N3 cases without `ARBARETO_LIVE_INPUT=1`.
- T042 capability skips that stay unverified: FR-028 during a download (`network-download`; no test uses the network), the Ukrainian load and the packaged gate without the cache.
- T044 review of the requirement-to-test map (tasks.md "Coverage", quickstart.md Q28), on 06daf1a0 plus the WP8 files. No product outcome depends on Git message text or an error message: the dictionary runs decide from the HTTP status, the `fetch` result, the byte count, and the SHA-256 (`src/git-service/dictionaries.ts`), and the renderer maps the typed `code` and `reason` to its texts (`SpellingPage.tsx`). The time bounds are contract values (the 30 s load deadline, the 120 s download and import deadlines, the service start deadline), and each gives its own typed reason. Folder names follow data-model §3 exactly, and file names come from the catalog list `DICTIONARY_FILE_NAMES`. No language is guessed: the user selects each language, and the per-script check uses the catalog `script` value from the letter count of data-model §16. The packaged tests find the `hunspell.wasm` response by its media type `application/wasm` and its SHA-256, and the count text by exact equality with the D17 text. Findings:
  - F-1 (test, low): `tests/gate/wasm-asset.test.ts:51` selects the Vite asset by the `.wasm` file-name extension before the SHA-256 check. A file without that extension stays unseen, so F14 fails and does not pass by mistake.
  - F-2 (test, low): `tests/contracts/dictionary-catalog.test.ts:155` compares each catalog `script` with `Intl.Locale(id).maximize().script`, the CLDR likely-subtags result. No product outcome uses it, but a CLDR change in Bun can fail the test without a catalog change.
  - F-3 (build, before 006): `src/frontend/highlight/guard.ts:53` refuses a bundle text that holds the marker strings `AGFzbQ` or `loadWasm`. The check only refuses. 006 added the exact WebAssembly magic and SHA-256 rule for binary assets.
  - F-4 (coverage): the map lists FR-028 only under T042, but no test can load during a real download without the network. The plan and tasks.md must name the download case as a manual or Sandbox check, or drop it from FR-028.
  - F-5 (coverage): SC-009 (N5) has no IME driver, and N4 covers one text scale per run. T043 or a manual run must cover the other two scales and the IME.

### T043 first run and the T058 cause, 2026-10-26, Windows 11 10.0.26300, build 1d0cddc8

- T043 ran the packaged gate of plan.md D3 on build 1d0cddc8. 77 of the 85 catalog languages passed. Each of these 8 languages added more than 256 MiB in at least one of its 3 runs (increase per run, MiB): eu 295, 218, 212; et 271, 206, 208; gl 350, 339, 333; ka 235, 263, 251; he 215, 290, 211; tr 288, 405, 388; uk 407, 268, 289; fy 380, 390, 393.
- Hunspell is not the cost. After a load, the WebAssembly memory of the worker is 30 MiB for uk and 45 MiB for fy.
- The cost is the copies of the dictionary files on the way to the worker. Each worker held the received base64 text, the `atob` text, the chunk bytes, the joined bytes, the decoded UTF-16 text, the UTF-8 copy of `FS.writeFile`, and the in-memory file. The gate loads two workers per language (plan.md D9), and V8 does not free the copies before the peak sample.
- Repro (investigator, local scratch): headless Edge, one page with both workers and one suggestion list, the sum of the private bytes of the Edge processes. Increase in MiB, the old path against a byte path: uk 278 to 313 against 150 to 158, fy 326 to 401 against 174, gl 318 against 138 to 150, tr 322 against 129. With raw bytes and no base64, the floor is 117 to 129 MiB.
- `hunspell-wasm` 0.3.0 `FS.writeFile` takes a byte array (the `ArrayBuffer.isView` branch of `wasm/hunspell.js`), so the bytes need no text form.
- Fix: T058, the byte path of plan.md D9 "A downloaded language". T043 then runs again on all 85 languages.
- T058 repro (local scratch, the same page with the bundled `spell-worker.ts` before and after T058, headless Edge 156, 2 runs each): peak increase in MiB, uk 286 and 281 before, 104 and 119 after; fy 372 and 375 before, 160 and 183 after. A Bun or Edge run decides nothing; the packaged T043 rerun decides.

### T043 rerun after T058, 2026-10-26, Windows 11 10.0.26300, build 604bd271

- Method: the packaged gate of plan.md D3, unchanged from the first run. `tests/windows/spelling-perf.test.ts` ran once per catalog language, with `-t "packaged gate <id>:"` and the local cache (local scratch). Each run printed one `OBSERVATION T042: gate` line, and the values below come from these lines by a script.
- Each of the 255 runs had the build `0.1.0 604bd2713a2076e6b0e5b60e06daaefa84c6a7de`, WebView2 `Edg/155.0.4283.62`, and the 004 reference PC (AMD Ryzen 7 4800H, 16 logical processors). The total test time was 7,795 s.
- Result: 84 of the 85 catalog languages passed. Of the 8 first-run failures, uk, fy, tr, gl, eu, et, and ka passed, and he failed again. The highest passing increase was 234.6 MiB (pl, run 2). The longest load was 2,106 ms (eu, run 2).
- he failed step 4: its increase per run was 234.0, 230.5, and 259.2 MiB, and the limit is 256 MiB (spec FR-017, SC-004). Its loads were 497 to 507 ms, and each run gave the count 10. `scripts/dictionary-gate.json` holds the he entry with its byte values.
- Rebuild: `bun scripts/dictionary-catalog.ts --offline` printed `LEFT_OUT he gate` and wrote 84 entries. The he entry is the only change in `src/contracts/dictionaries.json`.
- SC-009 change (coordinator decision, 2026-10-26): the right-to-left line of N4 (Q13, T041) uses Persian (`fa`), because `he` left the catalog. `fa` passed the gate. The test takes the line from the data-model §16 fixture of the cached `fa` files: positive words 0 and 1, and negative word 0. Hunspell with these files accepts `آئودی` and `آرام‌گرفته` (with U+200C) and refuses `ءآئءآئءآئ`.
- Values per run (runs 1, 2, and 3; MiB is 1,048,576 bytes; the count is the number of the count text, and it equals the negative fixture word count in each run):

| ID | Result | Baseline (MiB) | Peak (MiB) | Increase (MiB) | Load (ms) | Count |
|---|---|---|---|---|---|---|
| hy | pass | 215.9, 220.2, 216.5 | 383.4, 381.0, 380.3 | 167.6, 160.8, 163.8 | 282, 287, 291 | 10, 10, 10 |
| en-AU | pass | 212.9, 218.1, 213.5 | 349.0, 349.7, 361.7 | 136.1, 131.6, 148.2 | 184, 185, 191 | 10, 10, 10 |
| de-AT | pass | 219.6, 216.2, 212.0 | 355.7, 359.5, 358.0 | 136.1, 143.3, 145.9 | 243, 229, 250 | 10, 10, 10 |
| eu | pass | 215.5, 215.9, 216.4 | 444.0, 431.8, 433.1 | 228.5, 215.9, 216.7 | 2098, 2106, 2013 | 10, 10, 10 |
| br | pass | 215.2, 216.0, 215.2 | 417.9, 416.6, 404.8 | 202.7, 200.7, 189.6 | 390, 393, 394 | 10, 10, 10 |
| en-GB | pass | 215.7, 215.4, 217.8 | 352.5, 361.0, 353.7 | 136.9, 145.6, 135.9 | 182, 199, 187 | 10, 10, 10 |
| bg | pass | 213.6, 213.1, 215.9 | 363.5, 366.9, 370.8 | 149.9, 153.9, 154.9 | 229, 251, 240 | 10, 10, 10 |
| en-CA | pass | 213.5, 214.6, 213.8 | 349.4, 350.8, 351.0 | 135.9, 136.1, 137.2 | 192, 179, 178 | 10, 10, 10 |
| ca | pass | 214.1, 216.9, 215.1 | 394.6, 393.8, 393.0 | 180.5, 176.9, 177.9 | 334, 334, 335 | 10, 10, 10 |
| ca-valencia | pass | 213.3, 217.1, 213.3 | 390.7, 406.5, 392.6 | 177.4, 189.4, 179.3 | 340, 339, 342 | 10, 10, 10 |
| hr | pass | 216.4, 214.2, 213.6 | 353.7, 355.9, 357.9 | 137.4, 141.7, 144.3 | 241, 236, 234 | 10, 10, 10 |
| cs | pass | 215.7, 209.5, 211.2 | 401.5, 402.9, 413.0 | 185.9, 193.4, 201.8 | 400, 388, 391 | 10, 10, 10 |
| da | pass | 214.8, 216.8, 213.1 | 416.9, 415.4, 413.4 | 202.1, 198.6, 200.4 | 388, 393, 397 | 10, 10, 10 |
| nl | pass | 213.1, 225.1, 212.8 | 381.0, 390.3, 386.7 | 167.9, 165.2, 173.9 | 291, 304, 332 | 10, 10, 10 |
| en-ZA | pass | 218.1, 221.6, 214.1 | 356.6, 362.2, 352.0 | 138.5, 140.7, 137.9 | 178, 200, 180 | 10, 10, 10 |
| eo | pass | 213.7, 215.3, 219.3 | 350.3, 358.2, 345.7 | 136.6, 142.9, 126.4 | 183, 183, 201 | 10, 10, 10 |
| et | pass | 215.5, 211.9, 215.4 | 424.7, 429.3, 435.1 | 209.3, 217.4, 219.7 | 454, 435, 446 | 10, 10, 10 |
| pt-PT | pass | 220.2, 217.8, 216.0 | 373.9, 370.6, 370.5 | 153.6, 152.8, 154.6 | 194, 242, 237 | 10, 10, 10 |
| fo | pass | 212.7, 218.4, 216.2 | 367.8, 378.6, 364.7 | 155.1, 160.2, 148.5 | 283, 281, 291 | 10, 10, 10 |
| fr | pass | 212.7, 216.3, 215.7 | 368.2, 365.5, 371.4 | 155.5, 149.2, 155.8 | 240, 245, 232 | 10, 10, 10 |
| fur | pass | 223.6, 216.0, 214.1 | 349.8, 347.5, 347.9 | 126.1, 131.5, 133.9 | 188, 179, 180 | 10, 10, 10 |
| gl | pass | 223.7, 213.7, 212.9 | 426.3, 409.3, 409.1 | 202.7, 195.6, 196.2 | 705, 707, 699 | 10, 10, 10 |
| ka | pass | 221.8, 218.4, 221.4 | 426.6, 407.4, 410.2 | 204.8, 189.0, 188.9 | 339, 336, 338 | 10, 10, 10 |
| de | pass | 215.4, 216.1, 213.0 | 362.4, 357.0, 355.6 | 147.0, 140.9, 142.6 | 229, 248, 231 | 10, 10, 10 |
| he | fail | 217.2, 213.3, 212.2 | 451.2, 443.7, 471.4 | 234.0, 230.5, 259.2 | 507, 497, 498 | 10, 10, 10 |
| hu | pass | 213.6, 215.7, 213.3 | 417.7, 414.4, 416.4 | 204.0, 198.7, 203.1 | 396, 395, 395 | 10, 10, 10 |
| is | pass | 215.0, 216.2, 217.3 | 386.6, 381.2, 385.8 | 171.6, 165.0, 168.5 | 387, 386, 393 | 10, 10, 10 |
| ia | pass | 214.3, 215.3, 215.5 | 355.2, 360.6, 356.4 | 140.9, 145.3, 140.8 | 186, 240, 183 | 10, 10, 10 |
| ie | pass | 215.8, 216.7, 213.6 | 353.9, 346.2, 354.6 | 138.1, 129.5, 141.0 | 189, 197, 195 | 10, 10, 10 |
| ga | pass | 211.2, 214.0, 211.6 | 367.5, 364.8, 373.2 | 156.3, 150.8, 161.7 | 290, 235, 237 | 10, 10, 10 |
| it | pass | 216.8, 217.1, 217.5 | 361.8, 366.1, 367.9 | 145.0, 149.0, 150.4 | 234, 233, 228 | 10, 10, 10 |
| tlh-Latn | pass | 213.9, 214.0, 214.0 | 368.0, 341.9, 349.6 | 154.1, 127.9, 135.7 | 179, 180, 183 | 10, 10, 10 |
| ltg | pass | 215.1, 216.0, 214.4 | 349.7, 354.0, 351.4 | 134.6, 138.0, 137.0 | 182, 179, 183 | 10, 10, 10 |
| la | pass | 217.2, 223.1, 215.0 | 381.6, 382.3, 387.8 | 164.4, 159.3, 172.7 | 339, 287, 290 | 10, 10, 10 |
| lv | pass | 214.8, 211.8, 216.7 | 373.1, 379.3, 377.9 | 158.3, 167.5, 161.3 | 281, 281, 287 | 10, 10, 10 |
| lt | pass | 213.0, 214.1, 212.5 | 367.8, 366.8, 364.7 | 154.8, 152.6, 152.2 | 235, 233, 235 | 10, 10, 10 |
| nds | pass | 219.4, 214.8, 214.9 | 347.8, 342.8, 347.9 | 128.4, 128.0, 133.0 | 179, 182, 186 | 10, 10, 10 |
| lb | pass | 215.1, 216.9, 213.8 | 413.3, 405.9, 405.8 | 198.2, 189.0, 192.1 | 338, 334, 341 | 10, 10, 10 |
| mk | pass | 216.1, 214.5, 216.8 | 381.3, 383.9, 385.4 | 165.1, 169.4, 168.6 | 288, 280, 291 | 10, 10, 10 |
| es-MX | pass | 224.8, 216.6, 213.8 | 359.3, 356.0, 361.7 | 134.5, 139.5, 147.9 | 231, 235, 186 | 10, 10, 10 |
| ne | pass | 215.1, 215.2, 217.6 | 359.0, 355.0, 363.3 | 143.9, 139.8, 145.7 | 183, 239, 238 | 10, 10, 10 |
| nb | pass | 215.0, 213.9, 219.8 | 420.9, 425.5, 426.6 | 206.0, 211.6, 206.8 | 513, 452, 453 | 10, 10, 10 |
| nn | pass | 217.1, 215.6, 216.5 | 400.4, 397.5, 399.8 | 183.3, 181.9, 183.4 | 400, 339, 345 | 10, 10, 10 |
| oc | pass | 220.0, 212.7, 217.4 | 401.2, 394.4, 388.9 | 181.3, 181.7, 171.5 | 295, 279, 467 | 10, 10, 10 |
| fa | pass | 223.1, 221.7, 216.9 | 394.3, 385.5, 391.6 | 171.3, 163.8, 174.7 | 298, 283, 306 | 10, 10, 10 |
| pl | pass | 213.9, 215.1, 215.0 | 446.4, 449.7, 446.6 | 232.5, 234.6, 231.5 | 453, 445, 444 | 10, 10, 10 |
| pt | pass | 214.5, 216.9, 212.1 | 425.1, 424.3, 429.8 | 210.6, 207.4, 217.7 | 593, 602, 610 | 10, 10, 10 |
| ro | pass | 214.6, 215.1, 216.0 | 377.6, 376.5, 382.6 | 162.9, 161.4, 166.6 | 281, 286, 287 | 10, 10, 10 |
| ru | pass | 213.4, 222.8, 216.8 | 391.2, 403.4, 401.3 | 177.9, 180.6, 184.5 | 335, 335, 340 | 10, 10, 10 |
| gd | pass | 215.9, 215.2, 215.4 | 386.3, 388.5, 378.4 | 170.3, 173.4, 163.0 | 289, 282, 293 | 10, 10, 10 |
| sr | pass | 218.4, 216.4, 216.8 | 424.3, 423.0, 405.8 | 206.0, 206.6, 189.1 | 389, 391, 387 | 10, 10, 10 |
| sr-Latn | pass | 213.0, 215.8, 218.0 | 385.9, 394.0, 393.2 | 172.9, 178.2, 175.2 | 286, 333, 350 | 10, 10, 10 |
| sk | pass | 215.0, 219.3, 219.5 | 403.7, 411.3, 411.2 | 188.7, 192.0, 191.6 | 385, 342, 391 | 10, 10, 10 |
| sl | pass | 216.7, 215.2, 215.5 | 404.3, 398.8, 405.6 | 187.6, 183.6, 190.1 | 338, 344, 334 | 10, 10, 10 |
| es | pass | 216.4, 216.9, 213.5 | 368.5, 355.2, 360.8 | 152.1, 138.2, 147.3 | 232, 241, 188 | 10, 10, 10 |
| es-AR | pass | 215.4, 216.1, 215.9 | 357.7, 359.4, 356.7 | 142.3, 143.3, 140.7 | 230, 232, 240 | 10, 10, 10 |
| es-BO | pass | 212.4, 215.5, 216.4 | 356.7, 352.8, 360.7 | 144.3, 137.3, 144.2 | 232, 236, 234 | 10, 10, 10 |
| es-CL | pass | 216.9, 218.3, 226.8 | 358.3, 362.7, 360.5 | 141.4, 144.4, 133.7 | 235, 192, 251 | 10, 10, 10 |
| es-CO | pass | 214.4, 210.0, 212.7 | 361.9, 358.5, 354.3 | 147.5, 148.5, 141.5 | 233, 239, 250 | 10, 10, 10 |
| es-CR | pass | 216.1, 217.1, 216.1 | 361.4, 360.3, 353.1 | 145.3, 143.1, 137.0 | 237, 231, 196 | 10, 10, 10 |
| es-CU | pass | 216.2, 216.7, 219.7 | 361.1, 363.6, 361.7 | 145.0, 146.9, 142.0 | 235, 237, 237 | 10, 10, 10 |
| es-DO | pass | 212.8, 214.1, 216.1 | 361.2, 358.3, 359.2 | 148.5, 144.1, 143.1 | 230, 246, 234 | 10, 10, 10 |
| es-EC | pass | 216.2, 224.2, 213.8 | 359.5, 359.2, 359.8 | 143.3, 135.0, 146.0 | 231, 234, 240 | 10, 10, 10 |
| es-SV | pass | 213.3, 212.2, 216.9 | 358.3, 353.4, 356.4 | 145.0, 141.2, 139.5 | 236, 235, 241 | 10, 10, 10 |
| es-GT | pass | 216.0, 213.9, 214.5 | 363.6, 361.5, 353.8 | 147.6, 147.6, 139.4 | 235, 229, 238 | 10, 10, 10 |
| es-HN | pass | 216.3, 218.6, 214.9 | 362.1, 358.8, 366.1 | 145.7, 140.2, 151.2 | 232, 252, 182 | 10, 10, 10 |
| es-NI | pass | 209.4, 216.3, 214.8 | 360.2, 363.7, 356.6 | 150.8, 147.5, 141.8 | 228, 233, 247 | 10, 10, 10 |
| es-PA | pass | 213.3, 212.1, 216.3 | 366.6, 360.2, 358.6 | 153.2, 148.1, 142.3 | 234, 231, 233 | 10, 10, 10 |
| es-PY | pass | 215.9, 216.7, 217.4 | 358.9, 358.6, 359.1 | 143.1, 142.0, 141.6 | 184, 248, 239 | 10, 10, 10 |
| es-PE | pass | 212.1, 216.5, 217.5 | 353.1, 357.6, 363.8 | 141.0, 141.1, 146.3 | 239, 200, 232 | 10, 10, 10 |
| es-PH | pass | 225.7, 216.3, 215.6 | 358.0, 361.3, 359.6 | 132.4, 145.0, 144.0 | 234, 237, 234 | 10, 10, 10 |
| es-PR | pass | 214.1, 212.8, 211.9 | 356.3, 365.0, 352.6 | 142.2, 152.2, 140.7 | 232, 231, 231 | 10, 10, 10 |
| es-US | pass | 219.4, 217.0, 213.4 | 352.1, 364.8, 358.3 | 132.7, 147.8, 144.8 | 234, 238, 238 | 10, 10, 10 |
| es-UY | pass | 215.9, 213.8, 213.3 | 360.3, 356.2, 367.4 | 144.4, 142.5, 154.1 | 236, 241, 232 | 10, 10, 10 |
| es-VE | pass | 224.6, 214.3, 216.8 | 357.8, 363.0, 357.8 | 133.2, 148.6, 141.0 | 239, 231, 233 | 10, 10, 10 |
| sv | pass | 214.6, 209.9, 215.3 | 381.4, 379.3, 390.5 | 166.8, 169.3, 175.1 | 295, 281, 286 | 10, 10, 10 |
| sv-FI | pass | 216.3, 215.5, 215.5 | 387.2, 386.8, 382.5 | 170.8, 171.3, 167.1 | 286, 287, 247 | 10, 10, 10 |
| de-CH | pass | 216.6, 213.2, 213.2 | 360.3, 361.6, 357.8 | 143.6, 148.4, 144.7 | 234, 234, 229 | 10, 10, 10 |
| tr | pass | 213.0, 211.7, 211.7 | 400.3, 398.7, 410.9 | 187.3, 187.0, 199.2 | 707, 718, 698 | 10, 10, 10 |
| tk | pass | 212.4, 212.4, 213.7 | 364.8, 354.2, 357.6 | 152.4, 141.8, 143.9 | 229, 234, 234 | 10, 10, 10 |
| uk | pass | 216.8, 219.0, 216.0 | 401.5, 389.8, 397.8 | 184.7, 170.8, 181.8 | 761, 711, 707 | 10, 10, 10 |
| vi | pass | 215.5, 213.7, 216.4 | 343.1, 344.1, 340.9 | 127.5, 130.3, 124.5 | 179, 186, 188 | 10, 10, 10 |
| cy | pass | 214.0, 216.6, 221.7 | 358.0, 369.1, 356.7 | 144.0, 152.5, 135.0 | 233, 237, 228 | 10, 10, 10 |
| hyw | pass | 225.5, 216.5, 216.7 | 384.2, 377.2, 380.3 | 158.6, 160.6, 163.6 | 281, 290, 281 | 10, 10, 10 |
| fy | pass | 213.3, 216.6, 216.6 | 447.2, 447.9, 431.4 | 233.9, 231.3, 214.8 | 934, 868, 927 | 10, 10, 10 |

### Batch 3 review, 2026-10-26

Independent batch 3 review, reviewer agent, read-only. Verdict: passes after fixes. Resolution: 05ec5696 fixes every item, and de9f673e merges it into 006 ("Batch 3 review fixes" below).
- The packaged gate skipped a language with a partial cache. Fix: each catalog entry is its own case, and a missing file skips with `not-cached <id>/<name>`.
- SC-004 compared the median with the budget. Fix: the maximum of the counted runs decides, and the line also gives the median.
- The sampler had no bound for a run without WebView2 bytes. Fix: a sample with no WebView2 private bytes or another root PID fails the run.
- Some skips gave a wrong reason. Fix: each skip gives its real reason.
- A run without a load left no record. Fix: the run records its values, skips the menu step, and fails step 3.
- The gate lines did not report the sample gap. Fix: each run records `maxGapMs`.
- No test checked the gate list against the catalog. Fix: a contract test refuses a gate failure ID in the catalog.
- The `afterAll` check of the packaged files. 05ec5696 fixes it.

### Batch 3 review fixes, 2026-10-26

- The SC-004 timing cases compare the maximum of the counted runs with the budget. The OBSERVATION line also gives the median.
- The packaged gate makes one case per catalog entry. An entry with a missing cache file skips with `not-cached <id>/<name>`, and the qualification run counts the skip as unverified (spec SC-002).
- A gate run fails when a sample of its window has no WebView2 private bytes or another root PID. A run without a load skips the menu step, records its values, and fails step 3.
- The N4 Persian line is its own case. Without `fa`, that case skips with its reason.
- Open point: each gate run records `maxGapMs`, the largest gap between two samples. Plan.md D3 fixes 250 ms samples. Closed: plan.md D3 bounds the gap at 1,500 ms (user decision 2026-11-10, T064).
- v0.1.4 full run f016, 2026-11-22, code `26c75a01`: one gate run broke this bound. 007 research.md R7 "v0.1.4 records" holds the run.
  - `s5-spelling-perf`: 88 pass, 1 fail, 1 skip. The Q25 gate case of tk failed in run 3.
  - Message: `the tk run 3 sample gap is 1704 ms, above the 1500 ms bound` (validity check, `tests/windows/spelling-perf.test.ts:539`).
  - tk runs 1 and 2 gave gaps of 296 ms and 303 ms.
  - Across f011 to f016, 1,529 gate records have a largest gap of 380 ms. The failed tk run 3 wrote no record.
  - Rerun of 2026-11-22, only the tk gate (`-t "packaged gate tk:"`): 1 pass, 89 filtered out.
  - Rerun loadMs: 216.44, 216.49, and 164.17. increaseBytes: 146661376, 144306176, and 141008896. maxGapMs: 289, 281, and 281.
  - No cause is on record. The 1,500 ms bound and T064 do not change.
  - User decision 2026-11-22: "Accept record + rerun".

### T041 first packaged run, 2026-10-26, Windows 11 10.0.26300, build 73a9eb7b, WebView2 Edg/155

- N8 (source): Chromium builds ICU with `patches/wordbrk.patch` of chromium.googlesource.com/chromium/deps/icu. In `word.txt` and `word_POSIX.txt`, the patch removes U+002E and U+FF0E from `$MidNumLet` and adds them to `$MidNum`. It removes U+003A, U+FE55, and U+FF1A from `$MidLetter`. So UAX #29 WB6 and WB7 do not join two letters across these code points in WebView2. Bun uses the unpatched rules.
- N8 (measured): the worker and the page split `app.ts`, `e.g`, `a:b`, `e．g`, `a：b`, and `a﹕b` into two word segments. Bun keeps each as one segment. `don't`, `a·b`, and `a’b` are one segment in both.
- N8 (rule): data-model §11 skips each token with U+003A, U+FE55, or U+FF1A, and each token with an inner U+002E or U+FF0E. So every token where the two rule sets differ by this patch gives no word. N8 now compares the §11 words from the worker segments with the Bun words.
- N8 (remaining risk, unverified): Chromium and Bun can use other ICU versions or data. Another difference in the word rules or in the Unicode data gives other words in the worker than in Bun. N8 finds such a difference only for the vectors that it checks.
- N4 (measured): the first UI Automation `GetBoundingRectangles` call of a session gives an empty array. Later calls give the rects. The test polls each word until it gets a rect, with the bound `MAX_WAIT_MS` (10,000 ms). The test compares physical pixels on a per-monitor-aware thread, within 1 device pixel.
- N2 (measured): a key opens the menu with the focus on "Ignore", because "Finding suggestions…" holds the first item. The focus stays on "Ignore" when the suggestions arrive (plan.md D15).
- Q26 (measured): in forced colors, the focused item got `HighlightText` on `Highlight`, but its label span kept `var(--accent-foreground)` from the shadcn item class. The text contrast was 1.10:1.
- Q26 (measured, build de9f673e-dirty): the Chromium accessibility tree gave the Selected languages row no name. WAI-ARIA 1.2 gives `listitem` "Name From: author", so the row text is not its name. Each row now has the name of plan.md D17.

### T045 run 1, 2026-10-26, Windows 11 10.0.26300, build 73a9eb7b, WebView2 Edg/155.0.4283.62

- The logs are in local scratch. The WSL files gave 27, 12, 12, and 14 pass. `bun install --frozen-lockfile`, `bun run build`, `bun run typecheck`, `bun run export:schemas --check`, `bun run build:service`, and `bun run package` exit 0. `cargo test --locked`: 607 passed. `bun test tests/gate`: 173 pass. `bun run test:all` exit 0: 8,597 pass, 55 skip, 0 fail in 262 files.
- `bun run test:windows` exit 1: 146 pass, 21 skip, 11 fail. Six fails are 005 cases: Q11 Show in Explorer, SC-007 Open submodule, Q6, Q21, Q29, and Q32. Five fails are 006 cases: N2 and N3, N4, N8, Q26, and the SC-004 typed case (median 162.9 ms, budget 100 ms). T059 and T060 fix the 006 cases ("T041 first packaged run" above). 005 T099 on main fixes the Q11 and Q29 test harness.
- Harness defects of the run driver: `test:windows` ran without `ARBARETO_DICTIONARY_CACHE`, so the gate, the N4 Persian line, and the Ukrainian load skipped. The driver gave `-t packaged gate de:` without quotes, so control (1) ran every gate case and hit the 1,800 s step timeout, red and green. Control (2) failed red and green, because the unmutated typed case failed. So neither control proved anything. Run 2 quotes each argument with a space, passes the cache, and gives each control 60 minutes.

### T045 run 2, 2026-10-26, Windows 11 10.0.26300, build e7e85626, WebView2 Edg/155.0.4283.62

- Commands: the WSL files gave 27, 12, 12, and 14 pass. Install, build, typecheck, schemas, `build:service`, and `package` exit 0. `cargo test --locked`: 607 passed. `bun test tests/gate`: 173 pass. `bun run test:all` exit 0: 8,608 pass, 55 skip, 0 fail in 262 files. `bun run test:windows` exit 1: 244 pass, 19 skip, 6 fail: the 005 cases SC-007, Q6, Q21, and Q32, the N4 Persian line, and the fy gate case. Controls, each restored byte for byte: (1) the 1 MiB bound failed the de gate case, then the case passed; (2) the 1 ms bound failed the SC-004 typed case, then the case passed.
- Method: the packaged gate of plan.md D3, unchanged from the T043 rerun. The values come from the `OBSERVATION T042: gate` lines and the `GATE_FAILURE T042` line by a script.
- Result: 83 of the 84 catalog languages passed. The highest passing increase was 242.9 MiB (tr). The largest gap between two samples was 1,068 ms (eu).
- fy failed step 4: its increase per run was 268.6, 211.4, and 270.8 MiB, and the limit is 256 MiB (spec FR-017, SC-004). Its loads were 1,002 to 1,006 ms, and each run gave the count 10. `scripts/dictionary-gate.json` holds the fy entry with its byte values. Alone, fy gave 287, 277, and 292 MiB.
- Rebuild: `bun scripts/dictionary-catalog.ts --offline` wrote 83 entries. The fy entry is the only change in `src/contracts/dictionaries.json`.
- Comparison with build 604bd271 (investigator): the median increase per language rose by about 5 MiB (73 languages up, 11 down). The run-to-run spread is 8 MiB.
- The cause of the rise is not proven. The gate text is one line, so the mirror change cannot explain it. The harness change is ruled out.
- The largest part of the increase is the WebAssembly memory of the two spell workers.
- N4 (measured): Chromium clips UI Automation TextPattern rects to the visible text box. The Persian word on line 3 sat at the clipped bottom edge of the 34 CSS px field, so UI Automation gave the height 13 against 18 in the mirror. The test now scrolls the field to the line of each word before it measures.

### T045 run 3, 2026-10-26 to 2026-10-27, Windows 11 10.0.26300, build b66ef521, WebView2 Edg/155.0.4283.62

- The logs are in local scratch. The WSL files gave 27, 12, 12, and 14 pass. Install, build, typecheck, schemas, `build:service`, and `package` exit 0. `cargo test --locked`: 608 passed. `bun test tests/gate`: 171 pass.
- `bun run test:all` exit 1: 8,635 pass, 55 skip, 1 fail. The fail is an unnamed hook error: `EBUSY` at the removal of the served repository `http/cred.git` of a credentials fixture. The HTTP test remote stopped only its wrapper, and a Git request process still held the folder. Fix: main 74b15f62 (the remote waits for each Git request process before it stops), merged into 006 as b55439bd.
- `bun run test:windows` exit 1: 244 pass, 19 skip, 5 fail: the 005 cases SC-007, Q6, and Q21, the N4 Persian line, and the gl gate case (266.9, 176.6, and 172.5 MiB). Fixes: the N4 check waits until UI Automation reports the new scroll position (cbc3c46b), and T061 moves the chunks as bytes (below).
- Controls, each restored byte for byte: (1) the 1 MiB bound failed the de gate case, then the case passed; (2) the 1 ms bound failed the SC-004 typed case, then the case passed.

### T061 byte transfer of the dictionary chunks, 2026-10-27, Windows 11 10.0.26300

- Cause (investigator, T045 run 3 on build b66ef521, local scratch): the gl gate increase ranged from 162 to 279 MiB over the gl runs of the diagnosis, a spread of about 116 MiB (the T045 run 3 gate gave 266.9, 176.6, and 172.5 MiB). The cause is V8 GC timing of page garbage: the base64 chunk strings of the T058 form. The page heap grew from 15 MiB to 50 to 53 MiB per check load. The next major GC freed it 4 s or 8 to 9.5 s after the load, so the peak sample caught it in some runs only. A forced GC before the menu gave 154 to 171 MiB (spread 18 MiB).
- Decision (coordinator, 2026-10-27): the chunk bytes reach the page as binary, and the page transfers each buffer to the worker (plan.md D7 "Renderer body", D9, contract Δ1). The two workers of plan.md D9 stay. The investigator estimate was a peak increase of about 155 to 170 MiB and a spread of about 20 to 35 MiB.
- Transport fact: Tauri 2.12.5 sends an `InvokeResponseBody::Raw` command result over the IPC custom protocol as `application/octet-stream`, and its `ipc-protocol.js` gives the page `response.arrayBuffer()` (`src/ipc/protocol.rs:112-119`, `scripts/ipc-protocol.js:46-53`). The postMessage fallback gives a number array; the shell already refuses that fallback for requests (001 §1).
- Control (local scratch): a post without the transfer list failed the detach case "the page posts each chunk with its buffer in the transfer list" (12 of 13 pass, 1 fail).
- Method: the packaged gate of plan.md D3, unchanged from T045 run 3 (same `tests/windows/spelling-perf.test.ts`). Build `0.1.0 b66ef521bc4e9b5d48ad59c414338325c625ae7e-dirty` with the T061 change, WebView2 `Edg/155.0.4283.62`, the 004 reference PC. gl, uk, tr, and pl ran twice with `-t "packaged gate (gl|uk|tr|pl):"`, so 6 runs per language. he and fy are out of the catalog, and the app refuses an ID outside its embedded catalog. So they ran once on a scratch package of the same tree whose catalog came from `bun scripts/dictionary-catalog.ts --offline` without the he and fy gate entries. Both tracked files were restored byte for byte afterwards. Every run gave the exact fixture count.
- Increase per run in MiB, T061 against T045 run 3 (he and fy against their failing runs on 604bd271 and e7e85626):

| ID | T061 runs | T061 max, spread | Before | Before max, spread |
|---|---|---|---|---|
| gl | 223.5, 210.9, 152.6, 209.1, 210.7, 216.4 | 223.5, 70.9 | 266.9, 176.6, 172.5 | 266.9, 94.4 |
| pl | 205.0, 201.4, 144.8, 198.4, 201.2, 203.7 | 205.0, 60.2 | 251.6, 169.9, 170.4 | 251.6, 81.7 |
| tr | 189.8, 191.3, 198.1, 184.2, 197.0, 195.8 | 198.1, 13.9 | 166.7, 168.5, 178.7 | 178.7, 12.0 |
| uk | 199.3, 192.5, 193.7, 209.8, 199.3, 202.0 | 209.8, 17.3 | 171.2, 248.4, 160.7 | 248.4, 87.7 |
| he | 228.3, 227.6, 221.2 | 228.3, 7.1 | 234.0, 230.5, 259.2 | 259.2, 28.7 |
| fy | 185.8, 229.2, 248.0 | 248.0, 62.2 | 268.6, 211.4, 270.8 | 270.8, 59.4 |

- Result: the largest increase fell by 39 to 47 MiB for gl, pl, and uk, and every run of he and fy stayed within 256 MiB. The lowest runs fell too (gl 152.6, pl 144.8). The investigator estimate was not met. The median run rose by 25 to 34 MiB: gl 210.8 against 176.6, pl 201.3 against 170.4, tr 193.6 against 168.5, and uk 199.3 against 171.2. gl, pl, and fy still spread 60 to 71 MiB.
- Loads took 2,104 to 2,145 ms, as in T045 run 3 (2,113 to 2,138 ms). The largest gap between two samples was 476 ms.
- Open point (not proven): the memory that the common runs hold above the low runs. A candidate is the external `ArrayBuffer` memory in the two workers: the transferred chunk buffers and the joined file arrays become garbage after the Hunspell create, and external memory alone may not start a worker GC. A probe needs a per-target heap read of the page and of each worker before the peak sample.
- Catalog: he and fy passed step 4 in all 3 T061 runs (he 228.3, 227.6, 221.2 MiB; fy 185.8, 229.2, 248.0 MiB). So their entries left `scripts/dictionary-gate.json`. `bun scripts/dictionary-catalog.ts --offline` wrote 85 entries. The he and fy entries are the only change in `src/contracts/dictionaries.json`, with the same commit and hashes as before f77d79bb. The earlier gate records above stay. The T045 gate run decides again: a run above 256 MiB moves a language back into `scripts/dictionary-gate.json` (plan.md D3).

### T045 run 4, 2026-10-27, Windows 11 10.0.26300, build b55439bd, WebView2 Edg/155.0.4283.62

- The run used its own worktree at b55439bd, alone on the host. The logs are in local scratch. The boot view and the About view gave `0.1.0 b55439bd9e25752cb8932fd717b9d8572c4b74f2`. All 299 `ORIGIN` lines of `test:all` are under that checkout.
- The WSL files, each alone with `ARBARETO_WSL_DISTRO=Ubuntu-26.04`: facts 27 pass (360 s), branches 12 pass (808 s), staging 12 pass (644 s), settings 14 pass (883 s), 0 fail.
- Install, build, typecheck, schemas, `build:service`, and `package` exit 0. `cargo test --locked`: 609 passed, 0 failed, 9 ignored. `bun test tests/gate` with the cache: 175 pass, 0 fail. `bun run test:all` exit 0 (both steps): 8,640 pass, 55 skip, 0 fail, 8,695 tests in 262 files.
- `bun run test:windows` with the cache, exit 1: 247 pass, 19 skip, 4 fail. The fails are N4 and the three 005 cases SC-002 (Q6 memory), SC-005 (Q21 first ignore preview), and SC-007 (Open submodule). The 005 cases wait for the user's budget decisions.
- N4 cause: in WebView2, a field whose text fits has no UI Automation Scroll pattern, and the cbc3c46b check waited for a scroll there. f34e3c35 waits for the scroll only when the field can scroll. With f34e3c35 and the cache, the N4 file passed 3 of 3 runs against this package, with the Persian line measured each time.
- Gate: 85 of 85 catalog languages pass. he 159.4, 157.5, and 155.1 MiB; fy 187.6, 186.9, and 190.0 MiB. The highest increase is 190.0 MiB (fy). The largest spread is 37.5 MiB (gd). The largest gap between two samples is 457 ms (en-CA). No language enters `scripts/dictionary-gate.json`, and the catalog keeps its 85 entries.
- SC-004 and FR-028 (page clock): first open to English marks median 163.8 ms, max 173.0 ms (budget 1,000 ms). A typed character in 65,535 bytes with 9,362 marks: median 23.5 ms, max 27.9 ms (budget 100 ms), with no long task. The whole-text paste limit case took 1,636.1 to 1,917.6 ms (no budget). FR-028: a 64 KiB round max 16 ms, a suggestion list max 96 ms, and a Ukrainian load max 16 ms.
- N1 and F14: the package workers fetched `hunspell-B7u9vk2r.wasm` with status 200 and the reviewed SHA-256 under the T017 CSP.
- Skips that stay unverified: N5 (`japanese-ime`), N6 (`windows-sandbox`), N4 at 150% and 225% (`text-scale-150`, `text-scale-225`), the live-input cases (`ARBARETO_LIVE_INPUT=1`), the US2 keyboard run (`owned-distro-global`), and FR-028 during a download (`network-download`).
- Controls, each restored byte for byte: (1) the 1 MiB bound failed the de gate case (0 of 1), then the case passed (1 of 1). (2) The 1 ms bound failed the SC-004 typed case (0 of 1), then the case passed (1 of 1).
- Memory and pools (free GB, paged pool MB, nonpaged pool MB): before `test:all` 11.9, 6,443, 1,756; after it 10.42, 7,674, 2,049; before `test:windows` 10.57, 7,681, 2,051; after it 10.72, 7,740, 2,062.

### Converge, 2026-10-27, f34e3c35

- `/speckit-converge` read spec.md, plan.md, tasks.md, and the constitution against the code at f34e3c35. It found no constitution violation and no unrequested code.
- It appended Phase 10 with six tasks: T062 (FR-028 during a download, manual or Sandbox check), T063 (N4 at 150% and 225%, and N5 with an IME), T064 (a bound for the sample gap of plan.md D3), T065 (the import failure states against data-model §4, user decision), T066 (distinct names for the two Occitan licence regions), and T067 (the D17 texts of a Changed language that fails to load, and the chip preview).
- T046 stays open until T045 passes, and converge then runs again.

### v0.1.1 full run, 2026-11-13, Windows 11 10.0.26300, build de82eccd, WebView2 Edg/157.0.4341.46

- Build: code `de82eccd` on branch `v0.1.1-rc2`, installer SHA-256 `c1ba28d0b2cf62f161197f7ab3c6edf80e6eccedc207495d9f9fce453e5ad8b9`. Each gate line gave the build `0.1.1 de82eccdb06cc667a3db2f17060d28863d1baaa2`. The installed `arbareto.exe` equals the built exe after the NSIS marker patch.
- OS: Windows NT 10.0.26300.0, UBR 9974, x64, the 004 reference PC (AMD Ryzen 7 4800H, 16 logical processors). Prerequisites: Git 2.56.0.windows.2, WebView2 157.0.4341.46, Bun 1.4.4, rustc and cargo 1.99.0, WSL `Ubuntu-26.04` with Git 2.55.0, `ARBARETO_DICTIONARY_CACHE` set to the local cache.
- Commands, each exit 0: `bun install --frozen-lockfile`, `bun run build` (with `build:service`), `bun run typecheck`, `bun run export:schemas --check`, `cargo test --locked` (667 passed, 0 failed, 16 ignored), `bun run test:all` with `ARBARETO_WSL_DISTRO=Ubuntu-26.04` (10,212 pass, 56 skip, 0 fail), `bun run package`, `bun test ./tests/gate` with the cache (175 pass, 0 fail). Every `ORIGIN` line named the checkout under test.
- `tests/windows` ran one file per step (`bun test ./tests/windows/<file>`), each exit 0. The 33 files are exactly the files of `bun run test:windows`. `cargo check --locked` did not run, and no control mutation ran.
- The WSL files ran inside `test:all`, not alone: `workbench-wsl-facts` 27 pass, `workbench-wsl-branches` 12 pass, `workbench-wsl-staging` 12 pass, `workbench-wsl-settings` 14 pass, 0 skip, 0 fail.
- Contract and Git files (pass, skip, fail): `tests/contracts/spelling-editor.test.tsx` 64, 0, 0. `tests/git/dictionaries.test.ts` 28, 0, 0. `tests/contracts/spell-words.test.ts` 70, 0, 0. `tests/contracts/spelling-page.test.tsx` 62, 0, 0. `tests/contracts/bridge.test.ts` 17, 0, 0. `tests/contracts/dictionary-catalog.test.ts` 20, 0, 0.
- `tests/windows/spelling-packaged.test.ts`: 6 pass, 4 skip, 0 fail. Pass: F14, N1, Q24; N2, N3, Q8, FR-005 by keyboard; N4, Q13 at the current text scale; N4, Q13, SC-009 Persian line; N8; Q26, SC-007, FR-026.
- `tests/windows/spelling-perf.test.ts`: 89 pass, 1 skip, 0 fail. Pass: the two Q12 SC-004 cases, the two Q27 FR-028 cases, and the 85 packaged gate cases.
- SC-004 (page clock): first open to English marks, 5 app starts, median 145.9 ms, max 158.3 ms (budget 1,000 ms). A typed character in 65,535 bytes with 9,362 marks, 10 runs: median 21.8 ms, max 27.9 ms (budget 100 ms), no long task. Whole-text paste limit case: median 1,831.2 ms, max 1,878.5 ms (no budget).
- FR-028: a 64 KiB round max 48 ms; a suggestion list p95 32 ms, max 104 ms (22 inputs); a Ukrainian load max 16 ms. Budget: 95% within 100 ms, each within 500 ms.
- Skips that stay unverified, with their class: N2, N3 live (user input, `ARBARETO_LIVE_INPUT=1`); N5 (machine, `japanese-ime`); N6 (machine, `windows-sandbox`); Q26 US2 keyboard run in the package (unknown, unconditional skip `owned-distro-global`); Q27, FR-028 during a download (unknown, unconditional skip `network-download`). N4 ran only at the current Windows text size, 100%.
- Gate (plan.md D3, unchanged method): 85 of 85 catalog languages pass, 3 runs each, 2026-11-13 03:17 to 05:10 UTC. Each run had the build `0.1.1 de82eccdb06cc667a3db2f17060d28863d1baaa2` and WebView2 `Edg/157.0.4341.46`. The highest increase is 226.5 MiB (fy). The longest load is 1,930 ms (eu). The largest gap between two samples is 333 ms (hu). No language enters `scripts/dictionary-gate.json`. The values come from the `OBSERVATION T042: gate` lines by a script.

| ID | Baseline (MiB) | Peak (MiB) | Increase (MiB) | Load (ms) | Count |
|---|---|---|---|---|---|
| hy | 215.6, 215.1, 214.8 | 356.9, 366.4, 357.7 | 141.3, 151.3, 142.8 | 227, 272, 273 | 10, 10, 10 |
| en-AU | 213.3, 212.0, 216.2 | 340.1, 342.6, 344.2 | 126.8, 130.6, 128.0 | 169, 164, 188 | 10, 10, 10 |
| de-AT | 212.8, 215.3, 213.9 | 349.0, 346.8, 343.2 | 136.3, 131.5, 129.3 | 171, 220, 216 | 10, 10, 10 |
| eu | 214.6, 212.2, 213.6 | 391.8, 393.6, 399.0 | 177.2, 181.4, 185.4 | 1828, 1671, 1930 | 10, 10, 10 |
| br | 215.3, 213.5, 215.0 | 377.3, 371.7, 380.0 | 162.0, 158.2, 165.0 | 327, 325, 321 | 10, 10, 10 |
| en-GB | 215.0, 211.9, 211.6 | 340.3, 342.5, 342.6 | 125.3, 130.6, 131.0 | 171, 171, 168 | 10, 10, 10 |
| bg | 213.1, 213.0, 214.7 | 350.3, 347.4, 349.2 | 137.1, 134.4, 134.4 | 220, 217, 180 | 10, 10, 10 |
| en-CA | 214.7, 213.1, 212.2 | 340.6, 340.7, 342.4 | 125.9, 127.6, 130.2 | 168, 169, 164 | 10, 10, 10 |
| ca | 213.9, 212.8, 211.2 | 366.4, 362.9, 377.3 | 152.5, 150.2, 166.0 | 273, 268, 268 | 10, 10, 10 |
| ca-valencia | 212.5, 214.4, 216.3 | 378.0, 372.1, 366.1 | 165.5, 157.8, 149.8 | 275, 279, 276 | 10, 10, 10 |
| hr | 213.5, 216.6, 211.8 | 346.6, 350.3, 343.7 | 133.1, 133.7, 131.9 | 175, 169, 170 | 10, 10, 10 |
| cs | 213.8, 211.6, 214.6 | 374.3, 379.6, 372.4 | 160.6, 168.1, 157.9 | 326, 325, 330 | 10, 10, 10 |
| da | 214.2, 212.8, 212.1 | 381.0, 373.0, 374.8 | 166.8, 160.1, 162.7 | 331, 329, 330 | 10, 10, 10 |
| nl | 214.0, 217.1, 215.2 | 366.0, 366.6, 362.8 | 152.0, 149.5, 147.6 | 229, 235, 274 | 10, 10, 10 |
| en-ZA | 212.0, 216.8, 213.3 | 350.9, 359.0, 344.2 | 138.9, 142.3, 130.9 | 166, 163, 163 | 10, 10, 10 |
| eo | 213.9, 212.8, 214.7 | 347.8, 340.2, 345.4 | 133.9, 127.3, 130.7 | 165, 169, 167 | 10, 10, 10 |
| et | 217.1, 212.7, 212.1 | 397.9, 378.3, 378.7 | 180.8, 165.6, 166.6 | 377, 374, 374 | 10, 10, 10 |
| pt-PT | 216.1, 212.1, 214.6 | 351.2, 354.7, 352.8 | 135.1, 142.6, 138.2 | 220, 228, 216 | 10, 10, 10 |
| fo | 212.6, 211.1, 214.0 | 349.4, 347.1, 353.0 | 136.9, 136.0, 138.9 | 271, 269, 267 | 10, 10, 10 |
| fr | 217.0, 213.3, 212.8 | 356.9, 350.4, 350.2 | 139.9, 137.2, 137.4 | 223, 222, 217 | 10, 10, 10 |
| fur | 213.5, 212.3, 212.6 | 336.4, 348.4, 339.8 | 122.9, 136.2, 127.2 | 164, 170, 172 | 10, 10, 10 |
| gl | 216.6, 216.1, 214.7 | 416.1, 413.2, 417.3 | 199.5, 197.1, 202.6 | 643, 634, 597 | 10, 10, 10 |
| ka | 216.9, 212.2, 215.4 | 371.9, 367.5, 368.2 | 154.9, 155.3, 152.8 | 322, 322, 274 | 10, 10, 10 |
| de | 212.8, 213.2, 216.4 | 344.7, 349.9, 346.1 | 131.9, 136.7, 129.7 | 172, 181, 217 | 10, 10, 10 |
| he | 215.3, 214.1, 213.7 | 405.4, 403.2, 403.4 | 190.2, 189.1, 189.7 | 476, 425, 482 | 10, 10, 10 |
| hu | 216.8, 218.6, 214.2 | 377.2, 376.0, 379.4 | 160.4, 157.5, 165.2 | 369, 331, 341 | 10, 10, 10 |
| is | 214.9, 213.7, 212.9 | 355.8, 351.2, 356.7 | 140.9, 137.5, 143.8 | 319, 334, 325 | 10, 10, 10 |
| ia | 212.2, 214.0, 213.7 | 346.3, 348.0, 344.9 | 134.1, 134.0, 131.2 | 170, 170, 172 | 10, 10, 10 |
| ie | 212.9, 216.9, 217.1 | 343.7, 345.8, 345.1 | 130.8, 128.9, 128.1 | 121, 169, 174 | 10, 10, 10 |
| ga | 216.8, 215.2, 212.8 | 355.2, 357.2, 349.9 | 138.4, 142.0, 137.1 | 224, 224, 218 | 10, 10, 10 |
| it | 214.8, 211.3, 215.1 | 347.4, 343.0, 350.8 | 132.6, 131.7, 135.7 | 219, 213, 223 | 10, 10, 10 |
| tlh-Latn | 216.4, 213.0, 215.1 | 339.8, 338.3, 343.7 | 123.3, 125.3, 128.5 | 163, 161, 168 | 10, 10, 10 |
| ltg | 212.7, 213.5, 214.1 | 344.2, 347.1, 349.0 | 131.5, 133.6, 134.9 | 163, 166, 170 | 10, 10, 10 |
| la | 213.7, 214.7, 214.1 | 358.7, 363.3, 362.0 | 145.0, 148.5, 147.8 | 278, 276, 280 | 10, 10, 10 |
| lv | 211.9, 212.9, 215.3 | 354.0, 351.4, 351.7 | 142.1, 138.6, 136.4 | 220, 223, 217 | 10, 10, 10 |
| lt | 212.0, 213.9, 214.8 | 347.1, 347.0, 347.7 | 135.1, 133.0, 132.9 | 220, 187, 223 | 10, 10, 10 |
| nds | 215.0, 212.8, 214.2 | 343.7, 342.3, 345.1 | 128.7, 129.5, 131.0 | 174, 166, 165 | 10, 10, 10 |
| lb | 212.5, 212.0, 215.0 | 372.6, 367.0, 369.3 | 160.1, 155.0, 154.2 | 274, 286, 320 | 10, 10, 10 |
| mk | 214.1, 213.9, 213.6 | 362.3, 363.6, 361.1 | 148.2, 149.7, 147.5 | 226, 223, 219 | 10, 10, 10 |
| es-MX | 218.0, 214.7, 213.8 | 344.9, 344.1, 342.6 | 126.9, 129.5, 128.8 | 167, 165, 172 | 10, 10, 10 |
| ne | 213.0, 214.6, 212.9 | 345.9, 343.8, 344.6 | 132.8, 129.2, 131.6 | 173, 171, 182 | 10, 10, 10 |
| nb | 212.9, 212.5, 214.3 | 385.3, 382.3, 388.3 | 172.4, 169.7, 174.0 | 429, 426, 428 | 10, 10, 10 |
| nn | 213.8, 215.8, 216.1 | 362.4, 366.3, 362.1 | 148.6, 150.5, 146.0 | 323, 280, 328 | 10, 10, 10 |
| oc | 213.1, 213.2, 215.3 | 383.4, 365.9, 381.2 | 170.4, 152.8, 165.9 | 267, 224, 274 | 10, 10, 10 |
| fa | 216.2, 214.3, 214.1 | 367.9, 370.7, 366.5 | 151.8, 156.5, 152.4 | 274, 273, 226 | 10, 10, 10 |
| pl | 216.9, 213.5, 211.6 | 396.8, 395.1, 391.1 | 179.9, 181.6, 179.5 | 433, 428, 426 | 10, 10, 10 |
| pt | 212.1, 213.5, 213.8 | 398.1, 399.5, 400.7 | 185.9, 185.9, 186.8 | 534, 535, 534 | 10, 10, 10 |
| ro | 214.0, 216.1, 212.4 | 359.8, 359.2, 369.3 | 145.9, 143.1, 156.9 | 265, 271, 286 | 10, 10, 10 |
| ru | 214.3, 213.7, 214.9 | 372.9, 365.3, 365.8 | 158.6, 151.6, 150.9 | 323, 325, 281 | 10, 10, 10 |
| gd | 213.9, 213.9, 215.0 | 363.9, 370.7, 360.6 | 150.1, 156.8, 145.5 | 275, 270, 273 | 10, 10, 10 |
| sr | 212.0, 212.8, 213.4 | 373.6, 374.6, 376.4 | 161.6, 161.8, 163.0 | 321, 322, 330 | 10, 10, 10 |
| sr-Latn | 211.1, 214.1, 212.0 | 369.5, 372.5, 365.0 | 158.4, 158.4, 153.1 | 274, 273, 273 | 10, 10, 10 |
| sk | 213.3, 214.0, 214.6 | 371.5, 369.5, 373.5 | 158.2, 155.5, 158.9 | 326, 323, 322 | 10, 10, 10 |
| sl | 215.3, 213.8, 211.4 | 370.1, 370.3, 373.4 | 154.8, 156.5, 162.0 | 323, 275, 276 | 10, 10, 10 |
| es | 212.6, 213.6, 214.1 | 344.6, 347.6, 347.7 | 131.9, 134.0, 133.6 | 176, 166, 176 | 10, 10, 10 |
| es-AR | 215.6, 213.9, 213.3 | 347.7, 349.3, 349.6 | 132.2, 135.5, 136.3 | 165, 219, 163 | 10, 10, 10 |
| es-BO | 212.5, 215.3, 216.0 | 353.6, 349.6, 339.4 | 141.1, 134.3, 123.4 | 169, 170, 178 | 10, 10, 10 |
| es-CL | 212.9, 214.4, 211.2 | 342.8, 345.7, 342.3 | 130.0, 131.3, 131.1 | 163, 171, 225 | 10, 10, 10 |
| es-CO | 215.8, 212.1, 213.1 | 347.9, 344.3, 344.5 | 132.1, 132.2, 131.4 | 177, 169, 175 | 10, 10, 10 |
| es-CR | 214.5, 214.0, 214.2 | 346.5, 345.5, 344.0 | 132.0, 131.5, 129.8 | 167, 170, 166 | 10, 10, 10 |
| es-CU | 212.7, 212.6, 213.9 | 344.0, 341.3, 344.7 | 131.3, 128.8, 130.8 | 169, 220, 175 | 10, 10, 10 |
| es-DO | 212.3, 215.0, 217.6 | 346.3, 347.7, 350.4 | 134.0, 132.7, 132.9 | 172, 222, 172 | 10, 10, 10 |
| es-EC | 212.4, 211.9, 213.0 | 345.3, 343.9, 341.6 | 132.9, 132.0, 128.6 | 171, 216, 163 | 10, 10, 10 |
| es-SV | 213.1, 214.0, 213.9 | 345.9, 347.1, 348.0 | 132.8, 133.0, 134.2 | 165, 170, 167 | 10, 10, 10 |
| es-GT | 212.4, 212.4, 212.2 | 341.0, 341.9, 345.5 | 128.5, 129.4, 133.4 | 168, 169, 216 | 10, 10, 10 |
| es-HN | 216.7, 213.1, 214.1 | 350.8, 343.3, 347.8 | 134.0, 130.1, 133.7 | 169, 168, 169 | 10, 10, 10 |
| es-NI | 211.9, 214.4, 214.1 | 342.9, 345.4, 348.6 | 130.9, 131.0, 134.5 | 168, 170, 172 | 10, 10, 10 |
| es-PA | 212.7, 212.0, 213.2 | 343.9, 346.5, 346.2 | 131.2, 134.5, 133.0 | 172, 216, 178 | 10, 10, 10 |
| es-PY | 214.7, 212.9, 213.2 | 345.0, 343.3, 346.0 | 130.3, 130.4, 132.8 | 169, 171, 170 | 10, 10, 10 |
| es-PE | 214.3, 213.8, 214.0 | 347.4, 343.5, 343.0 | 133.1, 129.7, 129.0 | 170, 169, 170 | 10, 10, 10 |
| es-PH | 213.7, 217.2, 216.4 | 347.1, 348.3, 348.3 | 133.4, 131.0, 131.9 | 219, 169, 171 | 10, 10, 10 |
| es-PR | 213.4, 212.7, 212.3 | 346.3, 346.4, 344.7 | 132.9, 133.7, 132.3 | 167, 166, 231 | 10, 10, 10 |
| es-US | 212.9, 213.6, 216.0 | 344.5, 349.9, 350.0 | 131.6, 136.2, 134.0 | 168, 170, 168 | 10, 10, 10 |
| es-UY | 217.3, 211.3, 212.5 | 344.7, 341.2, 341.3 | 127.4, 129.9, 128.8 | 171, 181, 172 | 10, 10, 10 |
| es-VE | 213.6, 213.4, 216.8 | 346.4, 347.4, 342.8 | 132.9, 134.0, 126.0 | 167, 174, 171 | 10, 10, 10 |
| sv | 215.0, 213.8, 214.0 | 364.0, 361.5, 365.3 | 148.9, 147.8, 151.3 | 273, 222, 269 | 10, 10, 10 |
| sv-FI | 213.8, 212.0, 216.1 | 370.3, 358.2, 367.9 | 156.5, 146.3, 151.9 | 275, 267, 270 | 10, 10, 10 |
| de-CH | 217.2, 214.3, 213.1 | 351.2, 343.1, 349.5 | 134.0, 128.8, 136.4 | 172, 225, 221 | 10, 10, 10 |
| tr | 214.5, 210.0, 217.7 | 407.9, 399.5, 409.7 | 193.4, 189.5, 192.0 | 637, 633, 639 | 10, 10, 10 |
| tk | 212.1, 213.4, 215.2 | 353.3, 347.1, 352.0 | 141.2, 133.7, 136.8 | 225, 166, 173 | 10, 10, 10 |
| uk | 213.6, 213.4, 217.7 | 404.7, 407.9, 398.8 | 191.1, 194.5, 181.1 | 642, 635, 636 | 10, 10, 10 |
| vi | 215.3, 213.0, 212.3 | 336.3, 337.6, 333.6 | 121.0, 124.7, 121.3 | 167, 125, 169 | 10, 10, 10 |
| cy | 212.2, 218.0, 214.7 | 349.5, 350.1, 348.3 | 137.3, 132.1, 133.6 | 170, 172, 169 | 10, 10, 10 |
| hyw | 214.8, 214.4, 217.2 | 360.0, 361.4, 362.6 | 145.2, 147.0, 145.4 | 275, 230, 272 | 10, 10, 10 |
| fy | 213.8, 213.0, 213.7 | 430.0, 439.5, 435.1 | 216.2, 226.5, 221.4 | 788, 743, 798 | 10, 10, 10 |

- The full step table is in 007 research.md R7 "v0.1.1 full run (2026-11-13)".

### T043 catalog run, 2026-11-13, code daafd403, Bun 1.4.4

- `bun scripts/dictionary-catalog.ts --offline` ran with `ARBARETO_DICTIONARY_CACHE` set to the local dictionary cache. It exited 0 and wrote 85 entries, with the catalog commit `8cfea406b505e4d7df52d5a19bce525df98c54ab`. It made no network request (offline path).
- The content of `src/contracts/dictionaries.json` stayed equal. The script writes LF line endings, and a content compare gave equal.
- `bun test tests/contracts/dictionary-catalog.test.ts` gave 20 pass, 0 fail. Each `ORIGIN` line named the checkout under test.
- With the gate runs of "v0.1.1 full run" above, this record completes T043.

### v0.1.3 session at Windows Text size 225%, 2026-11-20, installed exe 9ed79992…

- Tests at code `9a88708d` from the l7 worktree. Every `ORIGIN` line named that worktree and the installed v0.1.3 exe.
- Host: Git 2.56.0.windows.2, display scale 125%, Windows Text size 225%.
- `tests/windows/spelling-packaged.test.ts`: 0 pass, 4 skip, 6 fail, 24.84 s.
- F14, N1, Q24 failed in `openRepository`: `TIMEOUT: no element named "References"` after 10,000 ms (`spelling-app.ts:242`).
- The app process stayed alive. So the next five cases failed at their start with `ANOTHER_INSTANCE`.
- These five cases are N2 and N3 by keyboard, both N4 cases, N8, and Q26.
- The file printed `OBSERVATION T041: N4 text scale 225%`, but N4 never reached its check at 225%.
- Cause 1, product defect: WebView2 scales the page twice, and `devicePixelRatio` read 2.8125. 001 research.md R7 "Windows text size" holds the record. Fix: 001 T422.
- Cause 2, test gap: at 225%, a 1280×800 window is in the constrained profile. There, References starts collapsed.
- So the UIA Tree "References" is absent until "Show references" opens it.
- The probe (local scratch v013-225/diag/probe.log) found the Tree only after a click on "Show references".
- The `session()` helper of the test file does not stop the app when `openRepository` throws. Fix: T068.
- T041, T060, and T063 stay open. Their N4 part at 225% waits for 001 T422 and T068.
- User decision 2026-11-20: v0.1.3 ships without this part. Log: local scratch v013-225/spelling.log.

### T068 code and 100% controls, 2026-11-23, installed exe 0abe197d…

- Code: branch `v0.1.5` at `9fc1938e` with the uncommitted T068 change. Build identity `0.1.4 62502c15…`. Windows Text size 100%.
- Every `ORIGIN` line named the l5 worktree and the installed exe `0abe197d…`. Logs: local scratch v015-t178-t068.
- Fix 1: `openRepository` (`spelling-app.ts`) waits for the root `data-profile`. When it is `constrained`, the step focuses the collapsed "Show references" toggle through CDP and presses Enter. It waits for `aria-expanded=true`, then for the UIA Tree "References".
- Fix 2: when `openRepository` throws, `session()` (`spelling-packaged.test.ts`) stops the app, waits for its exit, and throws the original error again.
- File run at 100%: `tests/windows/spelling-packaged.test.ts` gave 6 pass, 4 skip, 0 fail, 44.66 s. The skips are the live-input, N5, N6, and N4 at 150% and 225% capability skips. f016 also gave 6 pass.
- Control fix 1 (temporary edit, reverted): a 960×640 CDP viewport before `openRepository` gives the constrained profile at 100%. F14 with fix 1: 1 pass, and the log showed `profile=constrained`.
- The same control without fix 1: F14 failed with `TIMEOUT: no element named "References"` after 10,000 ms. This is the failure of the 225% session.
- Control fix 2 (temporary edit, reverted): a forced throw in the first `openRepository` call. F14 and "N2, N3, Q8" with fix 2: F14 failed, and "N2, N3, Q8" passed.
- The same control without fix 2: both cases failed. The second failed with `ANOTHER_INSTANCE: arbareto.exe runs as PID …`.
- No `arbareto.exe` process stayed after any run.
- Not run: the 225% file run and the 225% control without fix 1. They need Windows Text size 225%, which only the user sets. They run after 001 T422.
- `spelling-perf.test.ts` also calls `openRepository`. Its `profileTemplate` already stops the app in `finally`, so it gets fix 1 and needs no fix 2.

### v0.1.5 full run f017, 2026-11-24 to 2026-11-25, code 2157e842, WebView2 Edg/158.0.4370.33

- 007 research.md R7 "v0.1.5 records" holds the run. The logs are in local scratch `f017-full`.
- `s5-spelling-perf`: 87 pass, 1 skip, 2 fail. Both fails are T042 Q27 (FR-028) cases.
  - `FR-028 a 64 KiB round: 2 inputs, p95 224 ms, max 224 ms, durations [128,224]`.
  - `FR-028 a Ukrainian load: 8 inputs, p95 280 ms, max 280 ms, durations [280,184,80,16,16,16,16,16]`.
  - The target is p95 within 100 ms and each input within 500 ms (`INPUT_P95_MS`, `INPUT_MAX_MS`).
  - Before f017, the 64 KiB round gave 24 to 48 ms. The first Ukrainian input gave 16 to 56 ms (local scratch `f017-diag` notes).
- `s5-spelling-packaged`: 6 pass, 0 fail. Both spelling steps logged `Edg/158.0.4370.33`. f016 logged `Edg/157.0.4341.60`.
- SC-004 first open to English marks: median 193.2 ms in f017, 154.9 ms in f016. That case passed.
- 001 research.md R10 "WebView2 158 input delay" holds the A/B runs. On 158, v0.1.4 and v0.1.5 were both slow. 001 T425 holds the follow-up.

### Host Text size runs (2026-12-21)

- User-attended runs on the host. User decision 2026-12-21: "Run K12–K14 on your PC".
- Host: Windows 11 build 10.0.26300, WebView2 159.0.4402.72, 120 DPI. `devicePixelRatio` was 1.25, and the window inner size was 1280×800.
- Code: worktree l3 at 9f67fa66. `tests/windows` is unchanged since 19d84d53. The source `ORIGIN` lines name worktree l3.
- App copy: built from 19d84d53, `arbareto.exe` SHA-256 4d126ed10df1cf7f7b6295d6bbcb9c60e56df0bf11fd49d66580863f1a1477df. Every app `ORIGIN` line names this copy.
- The 001 T422 case printed `text-scale registry=150 css=1.5` and `registry=225 css=2.25`. So the app applies the Windows Text size on the host.
- 150%, the two N4 cases only: 0 pass, 2 fail. Each printed its `RECORD T041 N4 … 150%: text-scale registry=150 css=1.5` line.
- 225%, whole `spelling-packaged.test.ts`: 4 pass, 4 skip, 2 fail, exit 1. Passed: "F14, N1, Q24", "N2, N3, Q8, FR-005 by keyboard", N8, and Q26. Skipped: "N2, N3 live" (live input), N5 (no Japanese input method), and N6 (no Windows Sandbox). The Q26 US2 keyboard run also skipped (`owned-distro-global`). Failed: the two N4 cases.
- The N4 cases are "N4, Q13" and the Persian "N4, Q13, SC-009". Both failed at both sizes at the `scrollToLine` assert (`spelling-packaged.test.ts:265`). Each printed its `RECORD … text-scale registry=N css=M` line, so the text-scale assert passed.
- 225% probe, read-only, in a probe worktree: the commit message field had `clientHeight` 8 px. Its tray grid rows were `40.5px 0px 202.5px`. The composer was 103 px tall (top 642.5, bottom 745.5). The marked word started at the bottom edge of the field (704.6). The profile was constrained at 1280×800.
- Cause (app defect): the commit message field collapses in the constrained Commit view at large text sizes. The 150% geometry was not measured.
- T068 control without fix 1 at 225%, in a control worktree: "F14, N1, Q24" failed with `TIMEOUT: no element named "References"`.
- T068 control without fix 2, with a forced `openRepository` throw, at 225%, in another control worktree: F14 failed, and "N2, N3, Q8" failed with `ANOTHER_INSTANCE`.
- Each control's source `ORIGIN` lines name its control worktree.
- Logs in local scratch `s150` and `s225`.

### Controls of T054 and T057, 2026-12-22, Windows 11, Bun 1.5.0

- Each control ran one named case green, then one change, then the case again. Each file came back by SHA-256. Each `ORIGIN` line named the checkout under test.
- T054 item 1: a scratch preload delays `WebAssembly.instantiate` by 200 ms. With the wait, the F15 case passes. Without the wait, it fails: `loading` in place of `loaded`.
- T054 item 2: a plain string compare in `compareNames` of `src/contracts/dictionaries.ts` fails "compareNames maps A to Z to a to z" of `tests/contracts/dictionary-catalog.test.ts`.
- T057 item 1: a first focus without the `data-placeholder` filter fails "Shift+F10 never focuses Finding suggestions…". No refocus after a list change fails "a key menu whose popup holds the focus".
- T057 item 2: no menu selectors in the CanvasText edge rule fail "the menu content and the sub-content have the 1 px CanvasText edge".
- T057 item 3: `CanvasText` for the descendants of the focused item fails "the focused menu item fills with Highlight".
- T057 item 4: opacity 1, and a `ButtonBorder` box, each fail "an unavailable checkbox takes half opacity".
- T057 item 5: the limit reason first fails "with 3 languages selected, an unselected Ready row states the limit reason".
- T057 item 6: the folder without `font-mono` fails "the folder in a message row uses the code font".

## Records pass (2026-12-04)

- Source: local scratch `records-pass` (results, evidence, and one red and one green log per row).
- Code: branch `v0.1.5-main` at `4442ace0`. `git diff --quiet 9470c575 4442ace0 -- src src-tauri tests scripts package.json bun.lock` exits 0, so the code equals the v0.1.5-rc2 gate code.
- Method: one control mutation per row, a red run, a file restore checked by SHA-256, and a green run. Each `bun test <file>` ran from the checkout root. After each restore, `git status --porcelain` was empty.
- Every `ORIGIN` line of every run named the checkout under test. No line named another location.
- rc2 evidence: G6 `test:all` exit 0, 0 fail (007 research.md:1715-1718). G1 `cargo test --locked` gave 693 passed, 0 failed, 16 ignored (007 research.md:1705).
- T065 (ticked): Control (the row names none): `src/frontend/settings/SpellingPage.tsx:155` import-mismatch `failed: false` became `failed: true`. Red: `spelling-page.test.tsx` gave 60 pass, 2 fail; the T065 case "a failed import of a Changed row keeps Changed and its actions and shows the import text" (:393) failed at :398, and the import-mismatch case at :388. Green: 62 pass, 0 fail. `ORIGIN`: 5 lines per run, all in the checkout under test. Tick rule: 001 tasks.md:36 asks for one control mutation. No control reddened the other T065 case, "a failed load of English keeps Bundled ..." (:262).
- T067 (ticked): Control (the row names none): `src/frontend/settings/SpellingPage.tsx:484` `(loadFailed && service?.state === "ready"` became `(loadFailed`. Red: `spelling-page.test.tsx` gave 60 pass, 2 fail; the T067 cases at :230 and :240 failed at :237 and :246. Green: 62 pass, 0 fail. `ORIGIN`: 5 lines per run, all in the checkout under test. Tick rule: 001 tasks.md:36 asks for one control mutation. No control reddened the T067 chip preview case (:249).
- The tick commit changes only `specs/`.
