import { Plugin, WorkspaceLeaf, addIcon } from "obsidian";
import { DEFAULT_SETTINGS, LocalAgentSettings } from "./types";
import { LocalAgentSettingTab } from "./settings";
import { ChatView, CHAT_VIEW_TYPE } from "./chat-view";

// A simple custom "agent" glyph (no emoji) drawn as an SVG path.
const AGENT_ICON_ID = "local-agent-icon";
const AGENT_ICON_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
	<rect x="5" y="7" width="14" height="12" rx="3"/>
	<path d="M12 3v4"/>
	<circle cx="12" cy="3" r="1"/>
	<circle cx="9.5" cy="12.5" r="1.1" fill="currentColor" stroke="none"/>
	<circle cx="14.5" cy="12.5" r="1.1" fill="currentColor" stroke="none"/>
	<path d="M9.5 16h5"/>
	<path d="M3 12h2"/>
	<path d="M19 12h2"/>
</svg>`;

export default class LocalAgentPlugin extends Plugin {
	settings: LocalAgentSettings = DEFAULT_SETTINGS;
	private chatView: ChatView | null = null;

	async onload(): Promise<void> {
		await this.loadSettings();

		addIcon(AGENT_ICON_ID, AGENT_ICON_SVG);

		this.registerView(CHAT_VIEW_TYPE, (leaf) => {
			this.chatView = new ChatView(leaf, this.app, this.settings);
			return this.chatView;
		});

		this.addRibbonIcon(AGENT_ICON_ID, "Open Local Agent", async () => {
			await this.activateView();
		});

		this.addCommand({
			id: "open-local-agent-chat",
			name: "Open Local Agent chat",
			callback: () => this.activateView(),
		});

		this.addCommand({
			id: "toggle-local-agent-chat",
			name: "Toggle Local Agent chat panel",
			callback: () => this.toggleView(),
		});

		this.addSettingTab(new LocalAgentSettingTab(this.app, this));
	}

	onunload(): void {
		this.chatView = null;
	}

	async loadSettings(): Promise<void> {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
		// Propagate changes to the live view if it exists.
		this.chatView?.updateSettings(this.settings);
	}

	async activateView(): Promise<void> {
		const { workspace } = this.app;
		const existing = workspace.getLeavesOfType(CHAT_VIEW_TYPE);

		let leaf: WorkspaceLeaf;
		if (existing.length > 0) {
			leaf = existing[0];
			// Refresh settings in case they changed before the view existed.
			this.chatView?.updateSettings(this.settings);
		} else {
			leaf = workspace.getRightLeaf(false) ?? workspace.getLeaf(false);
			await leaf.setViewState({ type: CHAT_VIEW_TYPE, active: true });
		}

		workspace.revealLeaf(leaf);
		this.chatView?.updateSettings(this.settings);
	}

	async toggleView(): Promise<void> {
		const existing = this.app.workspace.getLeavesOfType(CHAT_VIEW_TYPE);
		if (existing.length > 0) {
			// Detach to hide. The view will be recreated on next open.
			existing[0].detach();
			this.chatView = null;
		} else {
			await this.activateView();
		}
	}
}
