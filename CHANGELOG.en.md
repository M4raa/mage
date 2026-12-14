# What's new in Mage

What changes from one version to the next, written for the people who use the app. The most recent version is at the top. Mage shows these same notes in its what's-new tab after an update, and in Settings › Versions.

## 0.1.10 — 2026-12-14

### Added
- **New welcome.** It replaces the wizard: Welcome → Options → Your AIs → Preparing → Done. "Your AIs" checks Claude Code, Codex and Gemini by itself and, if there is none, looks for a local AI (Ollama, LM Studio or another OpenAI-compatible server) and lets you "Add" it. For what's missing it shows the official command with "Copy the install command" and "Official guide": Mage doesn't install any AI on its own. If no Claude account is signed in, "Done" says so with "Go to Accounts".
- **Mage needs at least one AI.** With none usable, Mage opens only "Your AIs" ("Mage needs at least one AI") and doesn't let you continue until you have one; it checks again by itself when you come back to the window and with "Check again", and "Use a server…" takes you to Providers and models.
- **Missing Claude Code notice.** A Claude tab without Claude Code installed, or with one that doesn't respond, says so with the official command to copy and "Check again", instead of failing when you send. Settings › Accounts shows which Claude Code Mage uses: path, version and origin (official installer, npm or PATH).
- **Quote.** Selecting text in a message brings up "Quote": you write your reply (optional) and the quote is added with Enter or sent right away with Ctrl+Enter. Quotes stack above the prompt, each with its reply on hover, and in the sent message they show as cards.
- **"Push changes".** With unpushed commits, the PR bar shows "Push changes ↑N" (also in the branch menu and the Git panel): it pushes the branch to its target in one click and without forcing, and it is disabled, saying why, when there are commits to pull.
- **Usage on this computer.** The Context panel shows the conversation's CPU and RAM: its agent and everything under it, with the list of processes.
- **Folders and order of accounts on the home bar.** The avatars in the account bar are reordered by dragging or from their menu; dropping one on another creates a folder, which opens, can be renamed and ungrouped ("Create folder", "Remove from folder", "Ungroup folder"). "Visible on the home bar" (in Settings › Accounts) and "Hide from the home bar" (in the avatar's menu) take an account off the bar without touching it.
- **Why each permission is asked.** Claude's permission card says why it asks: an "ask" rule, the permission mode, the Auto mode classifier, a hook…
- **Paths that open.** A path in code in an answer opens the file in Files and, with `path:line`, at that line, highlighted.
- **Where the conversation is saved.** Below the input, "Conversation file" tells the path of its transcript and shows it in its folder.
- **The prompt highlights** links, "/" commands and mentions as you type.
- **Search in Artifacts**, by title or type.
- **Logs.** Settings › About › "Open the logs folder": what happened in Mage, to attach to a bug report, with no credentials and none of your messages' text.

### Changed
- **One-click installer (Windows).** It installs for your user with no screens and opens Mage when it's done. The options (adding `mage` to the PATH, a desktop shortcut and opening Mage when you sign in, which on Windows starts in the tray) move to the welcome's "Options" step.
- **Silent update.** Mage closes, updates without showing the installer and opens again.
- **The Library no longer has its own catalog.** Mage doesn't bring third-party skills, plugins or MCP, and "Add from the catalog" is gone from Skills, Plugins and MCP and connectors: what you see is what you install. If you installed Exa or Firecrawl with an earlier version, they are kept as your own common MCP, only in the account and engine where you installed them and with their key, and that's where you see and remove them. Everything else the catalog installed stays in Settings and is removed like any other.
- **The CI fix is offered, not launched.** "Auto-fix" becomes "Offer a fix": with CI broken or a conflict, the PR bar shows "CI failed" (or "Conflict with…") with "Try to fix it", and only that click asks the agent for the fix, which commits without pushing: nothing is sent or pushed without your click.
- **"Bypass permissions" doesn't ask.** When you switch to "Bypass permissions" or leave it, Mage reopens the conversation before the next message, so in "Bypass" it no longer asks you about a `git push`, and outside it it does again.
- **Detached conversation in its project.** A detached conversation launched from another opens its tab focused, in its project and with its instructions, and the launched card brings "Open conversation".
- **"Launch" card.** It stays in place: "Launching…" while it starts and, when done, a tick with the card dimmed.
- **Turn time.** It counts from sending and doesn't go back to zero mid-turn because of the queue; a reloaded tab no longer shows a fixed "0 s".
- **Gemini when reopened.** A reopened Gemini conversation shows its context, and Files lists what it read, wrote or edited; in the thread, an edit comes with its diff. Codex's context is also saved with the conversation.
- **Compact usage popover.** One line per window ("5h ▬ 30 % · 14:32"), without the word "reset"; only the list of accounts scrolls and the footer stays put.
- **Notification center.** It keeps the latest 100, and the bell says "99+" above 99.
- **Conversations sidebar.** The list loads more as you scroll down, without page buttons.
- **Context window.** The Inspector and the ring tell apart the model's window and the point where it compacts, and they update when you change model.
- **Subsessions.** They stay usable with their creator closed: if they ask, the question goes to you, and their result reaches the creator when it comes back. They only notify if they fail, and their chips show their status and open the conversation even if it's already closed.
- **"Refresh session"** always says how it ended, and an expired session is renewed by itself when detected. The red notice in Chats only shows for an account without a session and leads to "Go to Accounts".
- **Microphone notices.** They say the cause: no microphone, it's busy or the system doesn't allow it.
- **A single selection mark**, centered, only on list rows.
- A mention's chip no longer has "Use the path"; each tab has its own undo, and undo brings the mention back with its chip.
- A tool's failure unfolds in the thread.
- Clicking in the thread puts the focus on the input; Stop and "Queue" are centered with the box's other buttons, and the tabs above the prompt share its border and background.
- File cards use the thread's font.
- A word with a dot (like `console.log`) is no longer a path unless it has a known file extension.

### Fixed
- Mage finds Claude Code installed with npm and no longer uses the copy that comes with Claude Desktop.
- A Claude conversation that died before being saved no longer keeps retrying; if Claude Code can't find it, it says so, and "not active" says why the process ended.
- The error of an agent that never starts is no longer lost.
- A subsession that Mage closes no longer counts as open and with "Your turn", and the creator receives the error of a cut-off turn.
- The browser capture works with Mage minimized or covered, and the browser opens the `.html` files of trusted folders.
- The "/" sees skills installed outside Mage.
- New chat no longer suggests folders that no longer exist and warns about a project without a folder.
- The welcome no longer flashes for an instant when you reopen Mage.
- The message that keeps the cache warm is no longer sent with "Bypass permissions" or with live background tasks.

### Security
- The rules that ask permission for external actions (like `git push` or `gh pr create`) also apply through PowerShell, not only through Bash.
- No push goes out without your click: neither the CI fix nor "Push changes", which never forces.
- Mage no longer adds to your sessions MCP you didn't install yourself.

### Known limitations
- Usage on this computer hasn't been checked on Linux or macOS.
- "Push changes" relies on the last Fetch: if the remote moved on since, the push is rejected (without forcing anything).
- Gemini and Codex conversations from before this version don't have their context saved: they will from their next turn.

## 0.1.9 — 2026-12-07

### Added
- **Light migration.** "Migrate the conversation to…" offers "Full" (the same conversation, in the destination's format) or "Light": a copy that starts with a per-turn summary and the path to the full transcript, and leaves the original as it is. Conversations over 500,000 tokens suggest "Light". The migrated one stays in its project and pinned, and every message shows the icon of the provider that answered it.
- **Search by content.** The sidebar search also finds what was said and opens the conversation at the match; Ctrl+F ("Search in conversation") searches inside the one you have open.
- **Pin with a right-click.** "Pin" and "Unpin" on a conversation or a project.
- **Conversations sidebar.** "New chat" and "New project" fixed at the top; the "Projects" section with shortcuts to the pinned and most recent ones; the list takes the full height, in pages ("Previous · n/N · Next"); and "Show in Conversations" marks the open conversation in the list.
- **New chat.** Projects and folders in two columns, with "Recent" above them, and "Back to scratchpad" after picking a folder.
- **"Always allow" in Codex and Gemini.** Their CLIs don't have it: Mage keeps and applies it, for a command with its exact line, for editing inside the working folder and, in Gemini, for an MCP tool. Rules are shown, added, edited and removed in Settings › Hooks and permissions, and removing one stops it at once.
- **Gemini, on a par with the other two.** A Gemini conversation can create subsessions with Mage's MCP and "Branch"; it receives the common MCP, the common skills and your global `GEMINI.md` and `CLAUDE.md`; and its quota also shows in the usage summary.
- **Common skills, in all three.** The ones in `~/.claude/skills` also reach Codex and Gemini, and in Gemini a newly added skill is already there in the first conversation.
- **Files.** The panel has two zones: what the conversation touched, with its git status and its +/−, and a viewer for text, images, PDF and spreadsheets (CSV and XLSX, read-only). An edited file shows in full with the changed lines marked. In the chat, the card of what the agent wrote unfolds with its diff and "Open in Files", and the images and PDFs it quotes come with their thumbnail.
- **Git.** The branch selector brings Fetch, Pull, "Publish branch", "New branch…" and the local and remote branches; "View changes and commits" opens the Git panel, with the branch, the files with their status, each one's diff and the latest commits.
- **Voice dictation.** "Dictate by voice" in the prompt, with a shortcut and a preview: the text is inserted at the cursor and not sent. With Claude subscription accounts.
- **Attached documents.** PDF (up to 20 MiB), Word, PowerPoint, Excel and text, also from outside the conversation's folder. What can't be attached leaves its path with a notice, "Use the path" swaps an attachment for its path and "Retry" sends them again.
- **Artifacts.** A gallery of cards with thumbnails and filters (Relation, Account and Type), and a viewer that opens the real artifact on claude.ai with each account's web session ("Sign in to claude.ai" and "Sign out").
- **Accounts and usage.** A tab with "All" (a recommendation, the accounts ledger and what consumes most by account, model and project) and a page per account with its two windows as a timeline, its history and its figures. An "All" period, the token breakdown also in "All", and what can't be attributed to an account under "Unattributed", inside the total. What you launch from the terminal counts for the Mage account with that login.
- **Weekly warning threshold per account.** Set it in Settings › Accounts; it shows as a line in the status bar, the Usage panel, the widget and Accounts and usage.
- **Tabs above the prompt.** One per subagent, subsession and background task.
- **Chat.** Each message's time, in small type, and the provider's icon on every answer.
- **Settings by provider.** A filter (All, Claude, Codex, Gemini and Other) in Accounts, Providers and models, Skills, MCP and connectors, Plugins and Hooks and permissions; plugins, hooks and skills show with their provider. "Search settings" also finds by description and by value.
- **Themes with variants.** An Open VSX extension with several themes lets you pick the variant (Dark Modern can now be imported).

### Changed
- **New look.** A new palette in the light and dark themes (also in imported ones), the Figtree and JetBrains Mono fonts bundled, a single shape for dialogs, buttons and menus, and the prompt bordered in the account's color.
- **Projects by hand.** A project is only one you create with "New project", and a conversation belongs to the project where it was created or where you move it, not to its folder; subsessions inherit their creator's. What used to be grouped by folder goes to "No project".
- **Permission modes.** The slider is back, with a stop for each mode of the tab's provider, with its name and, above it, the explanation of the chosen one.
- **Scheduled tasks and Artifacts** each open in their own window, from their button on the left bar.
- **Stop** shows at once and works from the moment you send; stopping a Claude turn no longer shows as an error.
- **Large conversations.** They open at the end and load the rest as you scroll up, without jumps.
- **Gemini.** MCP reach it per conversation: "Sync with agy" is gone (Mage offers once to remove what it copied to its `mcp_config.json` earlier, keeping a copy first). agy launches with your real user folder and the "Folders agy sees from its profile" section is gone.
- **Instructions.** The project's go after the global ones and win in a conflict; your global `CLAUDE.md` also reaches the Claude accounts that aren't the main one; and in Claude the Instructions panel shows them in the order the CLI loads them.
- **Models.** Any model the provider gives is accepted, also when changing it in a conversation with your own provider. A Codex or Gemini conversation reopens with the model it had and, if it no longer exists, with the default one and a notice.
- **Accounts.** The status bar usage popover shows every account with its meters, the one in use at the top; the avatar menu brings "Switch to", "View usage" and "Manage accounts…"; and money comes with two decimals, with the exact amount in its tooltip.
- **Migration.** "New conversation with its history" is gone: "Light" does its job.
- **Shortcuts.** Key combinations show as your system writes them; "Take it away and use it here" leaves the other action "Unassigned".
- **Setup assistant.** It always starts at the first step, also from "Show it again", and with no accounts it says they are added in Settings › Accounts.
- Settings › MCP and connectors shows Mage's MCP in one row with its switch, and About › "View licenses" opens your version's on GitHub.
- Creating a file no longer opens the Files panel by itself.
- When adding a provider, a server that doesn't offer chat says so clearly.
- Menus no longer go off the screen.

### Fixed
- "Continue in:" moves the conversation to the chosen account and clears the limit notice.
- A stopped turn the agent doesn't close no longer swallows the next one.
- Migrating no longer loses messages with control characters or line separators, from Claude the active branch is migrated, what was migrated to Codex resumes with its account's provider, and conversations migrated to Gemini earlier can be opened.
- A Codex conversation stays in its project when you close the tab.
- A subsession's answer always shows as its card, doesn't title the tab and doesn't enter the prompt history; a message recalled from the history leaves the cursor at the end.
- A setting Mage doesn't understand no longer empties its list or the rest of the settings: only that item is dropped.
- With your own providers, a compaction mid-turn no longer leaves tool calls unclosed.
- Writing to a CLI that has just finished no longer leaves an uncaught error.

### Security
- **Dictation.** The account's token stays in the main process and never shows in an error, and the microphone is only granted to the main window.
- **Opening outside Mage.** It only opens documents from a known list (the rest is shown in its folder) and never runs anything.
- **Artifacts.** Each account's claude.ai web session lives in its own partition, hardened and off-limits to agents; the local copy of artifacts is gone and Mage deletes what was left of it.
- Deleting a Codex account deletes its "Always allow" rules.
- The key usage uses to recognize a conversation's account carries a local salt.
- Electron 44.11.6 and the MCP SDK, with their security advisories resolved.

### Known limitations
- How shortcuts show on macOS hasn't been checked on a Mac.
- Codex's "Always allow" stores the command as its shell wraps it: if Codex changes shell, the rule stops matching and it asks again.
- Gemini fixes Mage's own instructions and the "/" menu when the conversation is created: a common MCP added later reaches the conversations opened from then on, and a new skill is used by the model but may be missing from the "/" menu until the next conversation.
- Your own MCP in `~/.gemini/config/mcp_config.json` don't reach Gemini conversations in Mage for now.

## 0.1.8 — 2026-12-01

### Added
- **Redesigned Settings.** A navigation on the left with every section and, on the list ones, its counter; each section has the same list-and-detail shape. "Search settings" jumps to the control and highlights it, and Ctrl+F searches inside the dialog. "Manage accounts" is in the avatar and "Library" is gone: its skills, plugins and MCP are managed in their own section.
- **New or renewed Settings sections.** Skills with a catalog for Claude and Codex and "Uninstall" for your own and project ones; Plugins with detail, filters and "Add from the catalog"; Hooks and permissions with rules grouped by family; Trusted folders without the temporary folders and with yours marked; Providers and models with each CLI's version; Versions with the update status card; and About with collapsible third-party licenses.
- **Conversations with a selector.** "All", "Open" and "Need you", each with its counter; rows no longer repeat the account and archived ones go in their own folded section, at the end.
- **"Your turn" and the "Need you" tray.** Every row has a glyph with its state in front, and one that finished a turn you haven't seen yet says "Your turn". At the top of the sidebar, the tray gathers the conversations that ask for permission or wait for your turn, and Ctrl+J jumps to the next one (reassign it in Settings › Keyboard shortcuts).
- **Projects and subsessions in the sidebar.** Each project is a card that remembers whether it is folded, with a fixed counter and an always-visible "+"; "No project" goes last. Subsessions hang with an "L" line to each child, and each creator's folding is remembered.
- **agy over ACP.** Mage talks to agy through its ACP protocol: in the modes that ask, permissions appear in Mage's interface; cancelling a turn doesn't close agy; mode, model and effort change without relaunching it; resuming recovers the history; and images arrive as images.
- **New skills, without restarting Mage.** A skill you install or remove from Mage shows up at once in Settings › Skills and in the "/" menu of conversations without a session.
- **Clearer Activity.** Steps are numbered and each turn folds, with the active one open and the folding animated (except with reduced motion); when you come back to the tab it stays where you left it, with the jump-to-latest button.
- **Thinking, in the thread.** The "working" line unfolds the agent's thinking in the chat, and each turn keeps it folded.
- **Tabs.** Ctrl+Shift+T reopens the last 20 closed ones in each window; going back to a tab, the thread stays where it was (at the bottom, if it was at the bottom); a subsession can be moved to another account like any tab, and opening one that was already closed opens its history conversation.
- **HTML in a PR's body.** Collapsibles, links and lists show as such; the rest comes out as text.
- **Sign-ins leave a trail.** Sign-ins, renewals and state changes of each account are logged in `logs/auth.log`, inside Mage's data folder, without tokens or personal data. On a Claude account with an expired session, "Check again" reads the disk again and "Refresh session" looks at it before launching the CLI.
- **For agents.** In Mage's MCP, `mage_create_session` with `detached` opens an independent conversation, with no subsession link, and `mage_set_resume_on_reset` lets a session turn "Continue when the limit resets" on or off for itself.

### Changed
- **Panels.** Scheduled tasks and Artifacts show by default under Conversations (it applies once when updating; what you change later is kept); a task's conversations leave the general list and show in the task itself. In the bottom zone, the panel takes the full width.
- **Cleaner header.** The three-dot menu bar is gone (the native menu and the shortcuts stay), and so are the Create PR, Improve prompt, Handoff, Open terminal and Open in editor buttons.
- **Prompt.** Pasting files that aren't images attaches them like the "+" and the limit rises to 20 attachments; numbered lists renumber when you insert in the middle; the context % is a ring with the number in its tooltip.
- **Menus.** They grow from where they start, upward or downward.
- **Titles.** In Claude, after the first turn the CLI generates a meaningful title, and subsessions are born with their name. The Codex and agy history uses the title their CLI keeps before the first message.
- **Locks.** A conversation locked by a Mage instance that died is taken over automatically; "Take control" no longer exists.
- The `mage mcp` relay starts from a minimal entry point, lighter than before.

### Fixed
- A menu or dialog over the built-in browser no longer ends up underneath: the page freezes into a snapshot meanwhile.
- Moving the last tab of a secondary window closes that window.
- Codex: the history, usage and transcript also read the compressed rollouts (`.jsonl.zst`).
- Errors when creating a session from the terminal come out in the client's language.
- Linux: the AppImage uses the new runtime and, without FUSE, no longer writes the paths it extracts to its output (it broke `mage mcp`).
- Renaming a conversation of your own provider (Ollama, LM Studio…) goes straight through, without sending "/rename" as text.
- Reopening a closed tab that is still running in the background attaches to its session, without launching a second process.

### Security
- **Common MCP secrets in the system vault.** Values (variables and headers) are no longer stored in plain text: they are migrated on update, Settings shows "••••" with "Change" and "Show values" is gone. Without a vault (Linux without a keyring) they stay as they were and Settings warns you; they are copied to agy only if you confirm.
- **Codex no longer lets the agent's shell see MCP secrets.** Mage passes them in `shell_environment_policy.exclude`, which is merged with yours; a server with wildcards in a variable's name isn't passed.
- **The sign-in log, without personal data.** Your user folder appears as `~` and it carries no emails, sign-in URLs or tokens; on Linux and macOS only your user reads it, and it never goes over 2 MiB.
- The error from a broken agy `mcp_config.json` and the ones from common MCP no longer quote their content.

### Known limitations
- On Linux, the AppImage needs `libfuse2`; without it you get "Cannot mount AppImage". Start it with `APPIMAGE_EXTRACT_AND_RUN=1`, which leaves about 300 MB in `/tmp`.
- A skill added while a Claude conversation is already open isn't used by that conversation until you restart it: Mage tells you and offers to restart it with its history.
- With agy sync on, common MCP whose values are in the vault reach agy without those values until you tick their box.
- Going back to an earlier Mage version: it doesn't understand the vault references, and common MCP would start with a broken value until you write them again in Settings.
- A conversation started in "Bypass permissions" doesn't add the always-ask actions if its mode changes later without reopening it.
- The artifact viewer shows a local copy: it can reach the network, but without claude.ai cookies or access to other files.

## 0.1.7 — 2026-11-20

### Added
- **All your artifacts in Mage.** A new screen lists the artifacts you created and the ones shared with you, from all your Claude accounts, and opens them inside Mage without signing in to claude.ai. A published artifact's card says who can see it and links to change it on claude.ai.
- **Actions that always ask.** In Claude, publishing an artifact, `git push` and creating or commenting on GitHub with `gh` ask for permission also in Auto and Accept edits; only "Bypass permissions" skips it. The list is in Settings › Hooks and permissions.
- **Browser like Claude Desktop's.** Forward, copy the address, open it in the system browser, per-browser zoom (Ctrl + `+`/`-`/`0`) and pop it out to its own window without reloading the page.
- **Chat links.** A click opens in Mage's browser; Ctrl or middle click, in the system one; right click offers both and copy. It can be inverted in Settings.
- **Files in the chat.** Every file the agent creates or edits leaves a card in the thread that opens it in Files. A sent message's attachments show as cards with name and size, and open in Files › Attachments.
- **Closing a conversation that is working** asks: keep it in the background, close and stop it, or cancel. With "Don't ask again", change it in Settings › Storage.
- **Subsessions with confirmation.** If the agent creates a session without a model or effort, a "Launch" card shows the inherited values to review. Scheduled tasks, delegated sessions and Ultracode don't see it.
- **Usage and resume for agents.** Mage's MCP gives each account's 5-hour and weekly usage with its reset time, and a session can "continue when the limit resets" for the 5-hour window (never the weekly one), also from the tab's "+".
- **Subsessions close when done.** Five minutes after delivering its result, a subsession releases its process (unless created to stay alive) and reopens when you write to it; they no longer sit in memory for hours.
- **Host pairing.** A new terminal client (`mage chat`) asks for permission in Mage's window the first time; paired clients are revoked in Settings › Hooks and permissions.
- "Retry" on an account without a session reads again whatever the CLI wrote.

### Changed
- **Panels.** By default you see Conversations, Context, Files, Activity and Browser; the rest is in "Add panel". It applies once when updating; what you add later is kept. A hidden panel opens by itself when something asks for it.
- **Artifact always available** in Claude: the setting is gone.
- **Prompt.** The box is shorter, the line below it has less margin, the context % sits to the right of the model and the `/` and `@` menus open above the box.
- Mentioned-file chips in the prompt show their size.

### Fixed
- The marked tab could differ from the one shown when restoring with the active tab from an account that was gone.
- Ctrl+Tab (and opening from the widget, a task or a subsession) leaves the keyboard on the visible tab, also with split panes; an MCP question in the other pane no longer switches your tab.
- The "Browser" button opens `.html` files from the CLI scratchpad.
- An account's session state is read again after every turn.

### Security
- The local host no longer accepts, for any provider, full-access modes that never ask from the terminal.
- The host's startup token only allows reading; writing requires a paired client.
- MCP server secrets no longer travel in Claude's CLI environment, where the agent could read them with a command: they go to the account's MCP config file.
- Production dependencies without high advisories: Mage moves to zod 4, which closes the last one (GHSA-mrhx-c7xc-m3w5); Dependabot enabled and a CycloneDX SBOM with every version.

### Known limitations
- A conversation started in "Bypass permissions" doesn't add the always-ask actions if its mode changes later without reopening it.
- Reloading the window while a subsession waits for "Launch" loses its card.
- The artifact viewer shows a local copy: it can reach the network, but without claude.ai cookies or access to other files.
- Codex still receives its MCP secrets through the environment (not measured).

## 0.1.6 — 2026-11-16

### Added
- **Scheduled tasks.** Mage runs tasks at a set time or on repeat, only while the app is open. If a run was missed while Mage was closed, it runs once at startup and is marked "delayed". They have a full-screen view with "Yours" and "From Claude Desktop", and "Tasks" in the sidebar is merged into them. Each run opens its own conversation with the scheduled badge, whatever the provider, and doesn't take away your tab or account.
- **Subsessions.** A session created by the agent has its own name and hangs in the sidebar under the conversation that created it. In the chat it appears as a card that opens it, and its replies fold into "Received N messages". Those created by the Mage MCP don't open a tab until you click them, and their notices go up to the creating conversation, folded, and to its folder.
- **Ultracode in Claude.** A switch in the effort submenu; Mage remembers it per conversation, like the effort.
- **Capabilities in Settings.** Skills shows where each one comes from (yours, project, organization or a plugin) and, when you click one, its page with an overview and the contents of its SKILL.md, "Try in chat" and open its folder. Organization shows the policies applied to each account; editing them is a link to the Anthropic console, for administrators only. Plugins lists the installed ones and "Discover" the ones from the marketplaces the account knows, and lets you install, remove, enable and disable with the account's CLI; it warns that the plugins folder is shared by all your Claude accounts (installing or removing affects all of them; enabling or disabling, only the account). MCP and connectors has "Discover" and the connectors in a table.
- **Attach any file.** "Attach file" in the "+" and dropping onto the chat accept any file. Images go as images and the rest as an @ mention: a PDF is attached in Claude, text goes inside the message and anything else as a path. A file from outside the folder comes in as its path and the agent reads it with your permission.
- **Inactive tabs release their process.** After a few minutes unused and out of view, the agent's process is closed (not the tab) and resumes when you type. It never happens with "Keep cache alive" or background work, and the minutes can be changed, or turned off, in Settings.
- With an empty prompt, ↑ and ↓ go through the messages you sent in that conversation, like in the CLI.
- A link dropped onto the prompt inserts its URL.
- After rewinding, Activity shows the discarded branch dimmed and labeled.
- The Mage browser opens the `.html` files in the conversation's folder with their resources.
- A minimal user guide in `docs/`: installation, accounts, billing, the `mage` command and local data.

### Changed
- **Prompt box.** One-line text is centered with "+" and send. "Ask the agent to commit" moves to the "+". Below the input go permissions and model; effort, "More models" and Ultracode are inside the model menu, the same for all providers. Backspace after a list number deletes it whole.
- **No private conversations or "Shared".** On startup, private ones move to their account's normal history.
- **Sidebar.** Conversations without a project go at the top, below pinned ones and before projects. Each chat shows only its name, sorted by the last interaction, yours or the agent's. Projects appear expanded, and folders only change order if you drag them; a new one enters at the top.
- **Accounts and usage** now answers how much you have left, how you're doing (stacked daily usage), what uses the most, where the tokens go (with cache hits) and when you work the most (hours map), with colorblind-safe colors. In "All accounts", "By account" lists every account that used tokens, from Claude, Codex and agy.
- The status bar no longer has the provider and account indicator.
- With a menu open inside a dialog, Escape only closes the menu.
- The fallback list of Gemini (agy) models no longer includes the 3.6 ones.

### Fixed
- The cost of "Keep cache alive" on API-key accounts no longer adds up the conversation's running total. 0.1.4 claimed it was fixed and it wasn't; now it is.
- The thoughts of a rewound or diverged Claude conversation go back to their reply when you reopen it.
- `mage chat --account` with a path finds the account written in short or long Windows form.
- With your own provider (Ollama, LM Studio…), Escape and "Stop" also cut the wait for MCPs to connect.
- When migrating a conversation, the original no longer leaves its saved data behind (thoughts, PR and rewind state).
- Secret masking no longer corrupts the session ids returned by the Mage MCP.

### Security
- The package ignores `NODE_OPTIONS` and `--inspect`, and only loads its own `app.asar`, with an integrity check.
- Answering permissions from the terminal is off by default; you turn it on in Settings.
- MCP OAuth and agy sign-in only open `https` (and `localhost` for the OAuth return).
- The Mage browser doesn't open files from outside the conversation's folder.
- `SECURITY.md` explains the requests Mage makes on its own and why it presents itself as Claude Code when checking usage.

### Known limitations
- Scheduled tasks only run while Mage is open; those from Claude Desktop are shown without their schedule.
- Plugins' "Discover" only shows the marketplaces the account already knows; they can't be added from Mage.
- All Claude accounts share plugins, skills, commands, agents and conversations; today it can't be separated per account.
- A tab followed by a terminal or MCP client doesn't release its process when inactive.
- With agy there is no permissions dialog.
- The Windows installer isn't signed.
- Linux has only been tested on WSL without a desktop.
- A conversation rewound before this version may still show a misaligned thought.

## 0.1.5 — 2026-11-10

### Added
- **Accounts and usage.** Clicking the usage summary in the status bar opens a screen with all your Claude, Codex and Gemini (agy) accounts: on the left, each account with its usage windows and cost; on the right, the selected one in detail with its equivalent cost at list prices, tokens, replies, conversations, the limits hit, a chart by day and a breakdown by model. If you enter what you pay for the plan, Mage works out how much of it you use and how much value you get. From there you can also sign in or refresh the session, rename, change the color, hide or remove an account.
- **Background tasks.** Whatever the agent leaves running (a background command, a monitor) shows up in its own dock above the input, with its elapsed time and a button to stop it, so the chat no longer looks stuck.
- **"Refresh session"** on an expired account, and on startup Mage renews the expired ones by itself.
- In Settings › Providers and models, each provider is a card with its logo, and Codex and agy have a default permission mode and effort.

### Changed
- **Mage's MCP server is off by default.** Once on, every new or reopened Claude or Codex conversation loads it, private ones included (those already open are not relaunched). When it is off, the model knows it has no Mage sessions or browser and tells you so instead of replacing them with something else.
- **MCP and connectors, redesigned:** Servers, Connectors and Extensions use the same row (status, name, tags and the main action), and Mage's MCP is at the top with its switch.
- **New prompt box:** "+" (with the actions and attach image), the text and send; underneath, the account, folder, branch, "Shared" and the context % on the left, and the model, effort and permission mode (now a selector) on the right.
- The status bar reads "provider · account" and shows usage as two small bars with their %.
- **Agent questions:** you can jump to any question through its steps, "Something else" is one more option, single choice (circle) and multiple choice (checkbox) look different, and "Submit" is always enabled: whatever you leave unanswered goes as skipped. Half-finished answers are kept when you switch chats.
- Scratch conversations do not belong to any project unless you move them yourself, and projects are shown 10 at a time ("Show N more…"), the most recently touched first.
- Scrolling up in the chat shows "Jump to the end", centered above the input.
- Delegated sessions notify their creator with the reply and the creator carries on by itself. Read-only tools of Mage's MCP do not ask for permission.

### Fixed
- **Lag while typing, switching tabs and streaming:** Mage was re-reading the conversation index on every query. It now reads it once.
- The chat has its spacing between messages back; the wheel, ↑, PgUp or Home leave the bottom right away, and the chat only sticks again when you reach the very end.
- Coming back to a chat no longer loses the message to "SDK host reconnected".
- The agent's browser tools work again, and the browser panel takes its full height (it used to show blank).
- `@` and `/` suggestions appear above their character, not at the start of the input.
- The all-accounts usage popover scrolls and you can move the mouse into it.
- The "API billed" tag has its color back.
- An account's alias no longer carries the provider prefix.
- A shared conversation with no recorded account no longer shows the active account.
- In the editor, the bullet has its own space and lists use a hanging indent.
- The new chat's recent folders list is shorter and scrolls.

## 0.1.4 — 2026-11-08

### Added
- **Rewind, Retry and Branch.** From a message's bubble you can go back to that point in the conversation. With Claude you can also restore the files (checkbox off by default; it does not cover what was written with Bash). With Codex the conversation is rewound, not the files, and you can save a copy first. **Retry** repeats a turn and **Branch** opens a new conversation from that message ("Branch of …"). Whatever you had in the queue goes back to a draft.
- **Keep Claude's cache alive.** With a large conversation open (100,000 tokens or more, adjustable), Mage refreshes the cache before it expires with a minimal turn that does not stay in the conversation, so the next message does not pay for all of it again. It is configured in Settings, shows how many have been done and what they cost, and is off by default on API-key accounts.
- **The `mage` command in the terminal.** `mage chat` talks to your sessions from a terminal (it answers permissions and questions), `mage stop` closes a windowless Mage and `mage account add` registers an API-key account without the key going through the command line. On Windows, the installer adds it to your PATH (box checked); on Linux, the package leaves `/usr/bin/mage` if it is free. If no Mage is open, `mage` starts one without windows.
- **Terminal conversations show up in the window** as one more tab, with their account and model, and can be followed from both places.
- **Sessions that create sessions.** Mage offers itself as an MCP server to Claude and Codex (Settings › Mage MCP server): a conversation can hand work to another Claude or Codex one, ask its creator questions and return the result. Each delegate has its own tab with "Requested by …" and the maximum depth is adjustable (from 1 to 5).
- **The companion widget.** A pill that grows into a list of your sessions and their status (permission pending, error, working…), so you can answer a permission without going back to the window. It appears without taking your focus and respects "Do not disturb".
- **Capability library.** In Settings › Library: a curated catalog (with ECC) of skills, agents, MCP servers, hooks and plugins with their version, origin and license; a preview of what gets installed without running anything; install, enable, update and remove in your accounts without touching what isn't theirs. MCP servers that ask for a key store it in the vault.
- **Tasks.** A "Tasks" section in the sidebar to hand off general jobs (a document with sources, a summary, tidying up a folder) with their authorized folders and documents. The tab shows the plan, the progress and the deliverables, and Mage checks that the files exist and can be opened (it does not judge whether the work is good).
- **Built-in browser** in a panel, isolated from the rest of Mage, with a **pen** to draw on a capture and send it to the model.
- **New interface:** the sidebar gathers the conversations of all your accounts (Pinned, Projects, No project, Private) with filters and search (Ctrl/Cmd+K); redesigned tab, header and prompt box; `@` mentions of files, images and PDFs; a **pull requests** panel that tells apart PRs from different repositories with the same number; references to the chat's plan ("F0.4", "§3.4") become links; animated icons that respect "reduce motion".
- **The chat is much smoother** with long conversations: switching to a tab with thousands of messages goes from more than 1.6 s to about 130 ms.
- **Imported themes** with better contrast: Mage derives the borders, the selection and the focus when the theme does not tell them apart, and the text on the selection is readable (at least 4.5:1). An imported light theme now paints its colors.
- **Four buttons on every permission prompt:** "Allow once", "Allow for this session", "Always allow" and "Deny" (keys 1–4). "Always allow" exists only in Claude: it saves the rule, per command, in that account's settings and warns first that it will apply to all its new conversations. Codex and your own providers have "once", "this session" and "deny". Gemini (agy) doesn't ask for permission: it applies its rules without asking. "This session" and "always" aren't offered for questions or for `git push`, `git commit` or `gh pr create`.
- **Attach images** with a button in the prompt bar or by dropping them on the chat (as well as pasting them).
- **Snapping when resizing** panes and tools: the divider snaps to 25, 33, 50, 67 and 75 % (hold Alt or Shift to turn it off).
- **Delegated sessions inherit** the permission mode, effort and model of the session that starts them, unless the request says otherwise ("with sonnet, high effort and plan mode"). They can never have more permissions than their creator.
- The **Files** panel is grouped into Created, Edited, Read and Mentioned, also for Codex and agy.
- Typing `/` in the middle of a sentence suggests skills and project or plugin commands.

### Changed
- The Windows installer is named `mage-<version>.exe` (it was `mage-setup-beta-…`).
- On Linux the package is called **`mage-desktop`**: Debian and Ubuntu already have another package named `mage`. If you had the 0.1.3 `.deb`, uninstall it first (`sudo apt remove mage`).
- Deleting a Codex conversation really deletes it on disk (before, it only disappeared from the list), along with its revisions.
- The Windows installer asks for the language and Mage uses it on its first launch.
- `/rename <name>` renames the tab instantly, even while a turn is running.
- Copying a message with images copies the text and the first image (the system clipboard holds only one). In the text, each `[Imagen N]` image you added with the button or by dragging it carries its path; pasted ones don't.
- The default permission keys are now 1/2/3/4 (Deny moves from 3 to 4). Shortcuts you changed are kept.

### Fixed
- Conversations created from the terminal or by another session always use their own account and model; if Mage cannot tell which, the tab becomes read-only (it never charges another account).
- The error from an invalid API key is shown as an error, in the window and in `mage chat`, instead of an empty turn.
- `mage chat` no longer loses what you type before the session is ready.
- Escape on an open menu no longer interrupts the turn.
- An invisible bar no longer covers small tables in the chat.
- The AppImage in terminal mode works without a display.
- With a large zoom, all the chat notices are visible.
- `@` mentions also offer files in a folder that a parent repository ignores.
- `mage chat --account` accepts the name you gave in `mage account add --name`, and host errors come out in the terminal's language.
- Deleting a conversation also deletes what Mage kept of its rewinds.
- Migrating a new chat with no messages no longer makes the tab disappear.
- Gemini (agy) no longer fails to start with "--model … conflicts with --effort": for models that already carry the effort in their name, the effort control is hidden.
- Switching account on a new tab also switches its provider and model (the message could previously go out on the old account).
- Continuing a chat on another account keeps it in the same place, with its title and your unsent text.
- Sending with Ctrl+Enter right as the turn ends no longer leaves the tab busy with a 0-token turn, nor loses the message: Mage no longer causes the CLI to drop it and, if it still isn't submitted, says so and puts it back in the prompt.
- **Costs for API-key accounts were over-counted** in every conversation longer than one turn (the CLI reports a cumulative cost and Mage added it up on every turn). They are counted correctly from this version on; see "Known limitations".
- In tabs created from the terminal or by another session, the reply no longer appears twice.
- The selected model in the pickers is readable without hovering.
- A list bullet in the prompt no longer disappears when the cursor is next to it.

### Security
- The built-in browser does not share cookies or session with yours, has no access to Mage and only opens `http(s)` and `localhost`.
- Mage's MCP server only serves Mage's own sessions (each with its own credential) and each one only sees the sessions it created.
- A terminal client checks that the host is Mage's before sending it anything.
- The terminal (`mage chat`) and any other process can no longer switch a session to "Bypass permissions": only the window can.
- The Mage window no longer loads outside pages (for example, when a link is dropped outside the chat).
- Mage no longer passes to agents the Microsoft Foundry variables, the Bedrock token, Anthropic custom headers, `OPENAI_BASE_URL` or `GOOGLE_GENAI_USE_VERTEXAI` from your environment (they could change who gets billed).
- The MCP library is updated to 1.32.2, which fixes forwarding headers when following a redirect to another server.

### Known limitations
- The tools that let the agent drive the browser (navigate, click, type, capture) are not in this version: they will come in 0.1.5. The browser panel and the pen are.
- With Codex: files are not rewound; a task's extra folders are read-only; some of what is new (PDF mentions, a delegate's questions, the browser) could not be tested with a real Codex.
- With the virtualized chat, the browser's find (Ctrl+F) does not find messages that are not on screen.
- While a windowless Mage is running, the shortcut does not open the window: close it with `mage stop`.
- Linux: only tested on WSL without a desktop (Ubuntu 26.04, Debian 13, Arch). The rpm is generated untested.
- Installing and auto-updating from 0.1.3 on Windows has not been tested on a clean machine.
- Usage totals for API-key accounts saved before this version are inflated and are not recalculated. They only go back to zero if you remove the account and add it again. A conversation that already existed adds its cumulative cost once, on its first turn after updating.
- The cost of "Keep Claude's cache warm" on API-key accounts is still over-counted: fixed in 0.1.5.
- All Claude accounts share the conversations, skills, plugins, commands and agents in `~/.claude`, and a new account inherits the main account's permission rules; this can't be separated per account yet.
- With Codex, a delegated session's translation of Claude's permission mode has only been tested with tests.
- Deleting an `[Imagen N]` token from the text doesn't remove the attached image; remove it from its thumbnail.

## 0.1.3 — 2026-11-02

### Fixed
- A Claude conversation that was rewound in the CLI no longer shows, when reopened, the part that was discarded: Mage reads only the branch that is still alive, with all its tools, including those launched in parallel.
- A rewound Codex conversation appears only once in the history, and when reopened or migrated to another account what was discarded no longer reappears.
- The cost notice when changing model or effort says which tab it is for, also in an untitled tab ("New chat").
- The "Bypass permissions" notice appears when you turn it on, not when you return to a chat that already had it or when you reopen Mage.
- Long chat notices (including paths without spaces) wrap and no longer overflow the panel.
- Settings › Release notes has "Check for updates", which checks right away and says whether it is checking, whether Mage is up to date, whether there is an error or whether a version is ready.
- A Claude account without a valid login, the main one included, offers "Sign in" from the sidebar without recreating it.
- Closing a tab activates the next one (or the previous one), not the first.
- Tabs are reordered by dragging them in their bar, and dropping one onto another panel's bar brings them together.
- The ⏎ in the prompt is a button that sends; if sending fails, the message goes back to the box.
- Activity says it is loading, or gives the reason for the error, when reopening a conversation instead of "No activity yet".
- MCP OAuth login avoids ports blocked by the browser and explains invalid fixed ports.
- Avatars take the initial of the account name. Each new account gets the least-used color and keeps it when others are added, so they do not repeat while free colors remain. The default color of existing accounts may change once with this version; hand-picked ones are kept.
- Registering your own provider and immediately opening a conversation with it no longer fails with "Provider not configured".
- Conversations show an indicator while they load and the reason if they cannot be read.
- With the window split, a question in the other panel no longer steals focus, and the chat keeps showing the end when a question appears. "Something else" is reachable with the arrow keys.
- Settings › Storage has "Allow Artifact (publishes to claude.ai)", off by default: with it, Claude Code sessions can use the Artifact tool (applied when the conversation is reopened).
- New chats start with worktree turned off; each tab's choice is kept across restarts.
- Bullets in the prompt remain bullets on the cursor's line.
- New drafts are saved outside the temp folder. If an old draft disappears, its folder is recreated and the lost files are reported.
- Trust recognizes equivalent paths, allows authorizing the parent folder and respects revocations. Mage's drafts are trusted by default.
- The handoff uses a fork without persistence and does not add its internal instruction to the original conversation.
- A missing executable no longer causes repeated start-up retries.
- Bringing in a worktree's base accepts Mage's local copies and still rejects uncommitted changes.
- The Context panel no longer counts a cache that expired after a pause as a compaction: only the CLI's real compactions.
- A Codex turn's token usage counts all the model calls in the turn, not just the last one.
- A Codex or agy conversation recovers its model and effort when reopened from the history.
- Codex and agy tabs no longer come back empty when Mage restarts: they reopen with their conversation. A tab saved by 0.1.2 whose conversation cannot be found says so ("Open it from the account's history") and its first message starts a new one.
- A Codex or agy conversation that keeps working in the background can no longer be opened in another window from the history, and deleting it, moving it or reopening it for its agent is refused before touching it.
- The history sorts and dates Codex conversations by their last message: Codex does not update its files' modification date and a long conversation was left with the time it started.
- During "Create PR", a forced push or skipping hooks is denied even if the conversation has "Always allow Bash", also with the tab closed.
- Checking Git status revalidates the account's permissions before returning cached data.
- The vault explicitly rejects insecure Linux backends, even if they advertise encryption as available.
- Refreshing a truncated transcript replaces the previous history and its errors.
- Incremental reads keep their indexes after blank lines and wait for a partial line to finish.
- The built-in runtime recovers its tools when switching to a model that supports them.
- An error while checking a permission keeps a valid history so the conversation can continue.
- Closing a session releases the MCP client even if it is still querying its tools.
- Auto allows wildcards on internal files even when there are other names with Unicode characters.
- When answering a permission, the card stays on "Sending…" with the buttons disabled and closes with the decision Mage accepts. If another window or client answered first, it closes with their decision without an error; if sending fails, the error is shown and the permission stays pending.
- Errors coming from the main process are shown without the technical prefix "Error invoking remote method…".
- On Linux without `which` (Arch), Mage finds the programs on the PATH: the agents' CLIs, `gh`, `git`, the editors and the shell no longer show up as not installed.
- On Windows, renewing a conversation's lock or saving a setting while another process reads that file no longer fails: it retries for a moment.
- A new Codex conversation shows that it starts read-only (it asks permission before writing), with "Allow writing" so it can write inside its folder.

### Added
- Mage speaks **English**. In Settings › Appearance › **Language** you choose **System**, **Español** or **English**, and the interface changes instantly, without restarting. Dates, numbers and plurals follow the chosen language; in Spanish decimals use a comma ("1,2 s", "12,50 $"). What you send to the model does not change with the interface language.
- **Send now or queue.** With a turn running, **Enter** puts the message in the queue, which goes out when the turn ends, and **Ctrl+Enter** (**Cmd+Enter** on macOS) sends it now, to correct the agent while it works. The send button splits into **Queue ▾ Send now**. If the agent is waiting for a permission, the direct message reaches it when you answer. A queued message is edited in its own row (Enter saves and Escape cancels) and can be removed.
- Mage provides a local host for other clients: a private socket that only opens for whoever has that run's token, with a versioned protocol. It sees the same event stream as the window, answers permissions and questions (they are answered only once, whoever wins) and can send messages. It can create sessions in a folder that is already trusted; it does not grant trust on its own.
- A conversation open in another Mage instance (the installed one, the development one or another profile) is shown read-only, with the notice "Open in another Mage instance (<profile>)". If that instance releases it or closes, this one becomes the owner without clicking anything (also when returning to the tab or the window) and says so with "You can continue here now"; if it crashes, "Take over" appears. A `claude` launched by hand in a terminal cannot be locked from Mage.
- On Linux without a desktop, Mage starts as a windowless host (with `--headless` or without `DISPLAY`). Asking that host for the graphical interface says it is not available and does not restart it or touch its sessions.

### Security
- The local host answers a challenge signed with the session token, so a client can check that it is talking to Mage before sending it the token. A program that takes the host's name before Mage cannot impersonate it: without the token it cannot sign the answer.
- Creating a session from the local host requires the folder to be trusted, the same as from the window.
- The interface runs in Chromium's sandbox in all three windows (main, widget and debug).
- Commands on a session (send, answer, stop, change model…) are validated before reaching the engine and are only accepted from the window that created it or the main one.
- On Linux, if Mage starts without Chromium's sandbox (the AppImage does so when the system does not allow user namespaces), it warns persistently with the reason and recommends the .deb package or enabling those namespaces.
- If the local host fails to start, the window warns persistently with the reason; the interface keeps working. A failed start does not leave the host's token or address on disk.
- On Linux, Mage checks the keyring at startup without activating services and in under 3 seconds. If it is not installed, running or unlocked, subscription accounts keep working, and creating or using an API account gives an error with the keyring's state, your distribution's commands and the link to the guide; that attempt no longer leaves the account's folder created. Without a desktop, Mage asks for the Secret Service so it can use the vault.
