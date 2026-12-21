# Private imported memory

Open **Settings → Data controls → Private memory** (Turkish: **Ayarlar → Veri kontrolleri → Özel hafıza**).

Enter your name and choose **Import Claude memory folder**. Select the extracted Markdown folder, not the ZIP. The importer reads nested `.md` files, preserving their relative names, including `people/`, `projects/`, `areas/` and `topics/`.

The local selected model generates or checks a short **About me** draft. Root `profile.md`, `preferences.md`, `communication.md`, `tooling.md` and the existing editable summary are the only profile sources. Other people's files and project files are excluded from that prompt. Proposed facts must name the owner, include an exact source quote and pass a second attribution check. The user reviews and can edit the draft before saving; extraction is model-assisted and may omit uncertain facts. Other people's details stay in their own archive notes, not in the personal profile.

Choose which notes to import and save. **Select new notes** includes new people notes, labelled archive-only. Existing paths are skipped, preserving local edits. Save the personal profile on its own or edit individual archive notes later from the same Settings section. A conflicting saved revision is rejected instead of silently overwriting another edit.

The profile, paths and note text are stored together in `private-memory.enc`, encrypted with AES-256-GCM using the existing Vault key. On macOS the key stays in the Vault process and is obtained through the unchanged Keychain helper; Linux and Windows use the existing platform Vault initialization. There is no plaintext FTS/vector index or plaintext import sidecar. Unreadable ciphertext is preserved, and locked/unavailable Vault access fails closed. The original downloaded export is not modified or encrypted by Vunemi.

For a task, Vunemi supplies the approved profile (up to 1,200 characters) and at most three matching excerpts (each up to 1,200 characters; 4,000 characters total including paths). Matching uses normalized title/content terms in memory. It is a lightweight lexical search, so indirect paraphrases may not match. Archive context explicitly distinguishes the owner from connected people. It is passed in per-run background context and is not appended to persisted source history or memory events. Any answer the model writes is still an ordinary conversation message and may quote relevant information.

Import supports at most 1,000 Markdown files, 256 KiB per file, an 8 MiB encrypted payload limit, eight directory levels and 10,000 visited entries. Symlinks and non-Markdown files are ignored. Pending previews are memory-only, expire after 30 minutes and are cleared when cancelled or Settings unmounts. **Forget everything** clears this archive as well. Existing ordinary Vunemi notes in `memory.db` are a separate store; this feature does not migrate or encrypt those older notes.

## Folder-first import screen

In Settings > Data controls, choose the extracted Claude memory folder first. Vunemi reads the Markdown notes and shows the folder name and count. On the first import, enter the owner name and choose Prepare my memory; later imports use the saved owner automatically. Review the editable personal summary and choose Complete import. All new notes, including other people, are selected automatically; Review included files exposes optional individual selection. Existing notes stay unchanged. Cancelling does not save the draft or import any notes. Folder selection is an opaque, bounded in-memory token, valid for 30 minutes; the renderer cannot provide an arbitrary folder path.

Verification: both desktop TypeScript checks, 20 focused memory tests, 42 i18n tests and production build passed after this UI revision.

Installed-app acceptance: empty state starts with an enabled folder chooser; choosing the synthetic folder shows two notes, then the owner step. Preparing generates the owner-only draft and enables Complete import (2 notes) without individual selection. Optional file review shows both profile and person notes selected. Cancel returns to the empty state; the unsaved-owner reset is additionally covered by a renderer regression test. No real memory was imported.
