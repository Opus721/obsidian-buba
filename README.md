# Buba

Buba brings a visual asset library and a task tracker to Obsidian. Browse and organize the files in your vault, then manage tasks, projects, and milestones in Bases on a computer or phone. Files stay in normal vault folders, and each task is a Markdown note.

[Task tracking](#tasks-projects-and-milestones) · [Asset library](#visual-asset-library) · [Install](#install) · [What’s new in 1.7](CHANGELOG.md#170)

## Tasks, projects, and milestones

- **Plan work in Bases.** Switch between tables, lists, and boards. Set statuses and priorities, link tasks to projects, and track project milestones.
- **Keep a personal task list.** Open **My tasks** and use **Task sources** to pick which bases appear there. Open a task to see its properties, notes, attachments, and discussion together.
- **Create a task from the view you’re in.** Open **New**, choose the destination when more than one is available, and fill in the draft. In **My tasks**, the new task is assigned to you.
- **Start with a template.** Enable the Obsidian **Bases** core plugin, then choose **New base → Tasks** from Buba’s **Bases and pages** section. If Buba asks, enable the base’s **Tasks** role to include it in task views.

![Buba task table in Obsidian](docs/readme/bases-table.png)

![Buba board with tasks grouped by status](docs/readme/bases-board.png)

![My tasks and an open task page on a phone](docs/readme/bases-phone.png)

[See a status change in the table and on the board](docs/readme/bases-workflow.gif).

## Visual asset library

- **Browse files by appearance.** Open a folder in Buba to see previews for images, GIFs, videos, PDFs, Photoshop files, Illustrator files with embedded previews, and notes. Choose a grid, justified rows, or columns.
- **Organize assets in place.** Add folder covers, pin folders, and use tags, ratings, and comments on any file. Filter the grid or switch to a full-screen image and video viewer.
- **Collect references on an Obsidian canvas.** On desktop, drag files from the grid onto the canvas. The file panel lists the canvases that contain the selected asset.
- **Keep a record of AI-generated files.** When an agent records a generation passport, the file panel shows the model, prompt, references, parameters, and cost that the agent recorded.

![Buba asset library with a folder tree, image previews, and the file panel](docs/readme/desktop.png)

[See the grid layout and Quick Look in action](docs/readme/assets-workflow.gif).

On a phone, use long-press menus and swipe through the viewer. Dragging between apps, hover video previews, and opening the system font installer are desktop actions. Share files to Obsidian from another app to add them on a phone.

## Install

Buba 1.7 requires Obsidian 1.13.1 or later on desktop or mobile.

- **Install from Obsidian.** Open **Settings → Community plugins → Browse**, find **Buba**, then install and enable it.
- **Install a specific build.** Get `main.js`, `manifest.json`, and `styles.css` from the same build. Put them in `.obsidian/plugins/buba/` inside your vault, restart Obsidian, and enable **Buba** in **Community plugins**. [Published builds on GitHub](https://github.com/Opus721/obsidian-buba/releases).

Open Buba from its ribbon icon. On first use, Buba offers to enable automatic link updates and detection of all file extensions. Use those Obsidian settings to keep links accurate after moves and see formats such as PSD and AI.

This README describes 1.7. The version available through Community plugins is the current public release.

## For AI agents

For work on your computer, give your agent the [Buba skill](skills/buba-obsidian/SKILL.md). With desktop Obsidian running and its command line enabled, `obsidian buba:passport-help` explains how to record generation passports. It also documents an inbox that agents can use when they cannot run the command line.

### Optional agents’ service

You can pair a device with a service you run. An agent with access to a shared base can read it and queue changes while your computer is off. A paired device applies those changes once online and checks for conflicts with your edits.

- **Pairing.** Buba sends a pairing code, device ID and label, and public signing key to your service. The private key stays on the device. Requests go to the paired HTTPS address, with loopback HTTP available for a local service.
- **Base sharing.** When you turn on **Open to agents**, the service receives the selected base’s setup, row values, page text, discussions, and history, as well as the vault’s people directory. Text can include file and link labels. This sharing excludes other notes and the contents of existing vault attachments.
- **Image attachments.** You can enable image transfers for a shared base separately. An authorized agent can upload images to your service for a compatible desktop device to download and attach to a row or comment.
- **GitHub connection.** With your authorization, your service can read pull-request and branch details from selected GitHub repositories. Configured bases can use these details to display the pull request and update a task’s status.
- **Stop sharing.** Pause or disconnect a device in **Settings → Buba → Bases → Agents’ service**. Turn off **Open to agents** and let the service receive the change to remove that base from the service. Copies can remain in daily backups for up to 30 days.

## Data and privacy

- **Local use.** The plugin works offline and has no telemetry. Local features require no account or payment. The optional service and GitHub connection use the network as described above.
- **Vault data.** Bases, file tags, ratings, comments, and generation passports use `__buba-data` in the vault. Include that folder in your backups and device sync. With Obsidian Sync, enable **Sync all other types** so its data files are included.
- **Device data.** The plugin caches previews locally and keeps its settings in the plugin folder. The local error log can contain file paths. On phones and tablets, the log is in `__buba-data` and can sync with the vault. Buba keeps the error log out of requests to its agents’ service.
- **Files and clipboard.** Buba reads files you choose to import and writes exported attachments to the folder you choose on desktop. It uses the clipboard when you copy or paste. To install fonts on Windows or macOS, Buba opens the system font window. The operating system installs the fonts when you drop them there.

Buba uses the Obsidian interface language for English and Russian. It follows your current theme and also works with the [Buba theme](https://github.com/Opus721/obsidian-buba-theme) and [Style Settings](https://github.com/community-archive/obsidian-style-settings).

## License

[MIT](LICENSE). See the [third-party notices](THIRD_PARTY_LICENSES.md) for bundled libraries. Photos in the asset-library screenshot are from [Unsplash](https://unsplash.com).
