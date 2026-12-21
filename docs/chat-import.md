# Import ChatGPT and Claude chats

Open **Settings → Data → Import chats** (Turkish: **Ayarlar → Veriler → Sohbetleri içe aktar**).

1. Export your data from ChatGPT or Claude, then extract the downloaded archive.
2. Choose its `conversations.json` file. A single conversation JSON or a split export JSON containing the same structure also works.
3. Search and select the conversations to keep, or select all new chats.
4. Import the selection. Open a conversation in the sidebar to read it or continue with your selected Vunemi model.

The importer runs locally. It keeps user and assistant text, code blocks, available timestamps and the provider name. Projects, attachments, images, thinking, system instructions and tool calls/results are excluded. It follows ChatGPT's selected branch; ambiguous or broken conversations are skipped rather than merging branches. Unsupported and empty records are counted in the preview.

Existing imports are skipped by provider and conversation ID, even after renaming or continuing them in Vunemi. A later export does not merge updates into a chat already imported. Deleting an imported chat allows importing it again. If an export has no provider ID, an exact-transcript hash is used.

Select an extracted JSON file of up to 128 MiB. ZIP files, account synchronization and Codex imports are not supported in this version. Previews expire after 30 minutes; choosing another file or closing the panel clears them. Text is stored using the same private, atomic session files as other Vunemi chats. Continuing a conversation uses the model's normal context limits and compaction behavior.
