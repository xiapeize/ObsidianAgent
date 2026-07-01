import { App, PluginSettingTab, Setting } from "obsidian";
import type LocalAgentPlugin from "./main";
import { DEFAULT_SETTINGS } from "./types";

export class LocalAgentSettingTab extends PluginSettingTab {
	plugin: LocalAgentPlugin;

	constructor(app: App, plugin: LocalAgentPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		containerEl.createEl("h2", { text: "Local Agent Settings" });

		new Setting(containerEl)
			.setName("API Base URL")
			.setDesc(
				"Base URL of an OpenAI-compatible endpoint. Examples: " +
					"http://localhost:11434/v1 (Ollama), " +
					"http://localhost:1234/v1 (LM Studio), " +
					"http://localhost:8080/v1 (llama.cpp server)."
			)
			.addText((text) =>
				text
					.setPlaceholder("http://localhost:11434/v1")
					.setValue(this.plugin.settings.apiBaseUrl)
					.onChange(async (value) => {
						this.plugin.settings.apiBaseUrl = value;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName("API Key")
			.setDesc(
				"Optional for most local servers. Required when pointing at a hosted OpenAI-compatible endpoint."
			)
			.addText((text) => {
				text.inputEl.type = "password";
				text
					.setPlaceholder("sk-... (leave empty for local servers)")
					.setValue(this.plugin.settings.apiKey)
					.onChange(async (value) => {
						this.plugin.settings.apiKey = value;
						await this.plugin.saveSettings();
					});
			});

		new Setting(containerEl)
			.setName("Model")
			.setDesc(
				"Model name as exposed by the server. For Hermes-style models try 'hermes', 'nous-hermes2', 'Hermes-3-Llama-3.1-8B', etc."
			)
			.addText((text) =>
				text
					.setPlaceholder("hermes")
					.setValue(this.plugin.settings.model)
					.onChange(async (value) => {
						this.plugin.settings.model = value;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName("System Prompt")
			.setDesc("Instructions that steer the agent's behavior.")
			.addTextArea((text) => {
				text
					.setPlaceholder("You are a helpful assistant...")
					.setValue(this.plugin.settings.systemPrompt)
					.onChange(async (value) => {
						this.plugin.settings.systemPrompt = value;
						await this.plugin.saveSettings();
					});
				text.inputEl.rows = 6;
				text.inputEl.style.width = "100%";
			});

		new Setting(containerEl)
			.setName("Temperature")
			.setDesc("Sampling temperature (0 = deterministic, 1 = creative).")
			.addText((text) =>
				text
					.setPlaceholder("0.7")
					.setValue(String(this.plugin.settings.temperature))
					.onChange(async (value) => {
						const parsed = parseFloat(value);
						if (!isNaN(parsed)) {
							this.plugin.settings.temperature = parsed;
							await this.plugin.saveSettings();
						}
					})
			);

		new Setting(containerEl)
			.setName("Max Tokens")
			.setDesc("Maximum number of tokens to generate per response.")
			.addText((text) =>
				text
					.setPlaceholder("2048")
					.setValue(String(this.plugin.settings.maxTokens))
					.onChange(async (value) => {
						const parsed = parseInt(value, 10);
						if (!isNaN(parsed) && parsed > 0) {
							this.plugin.settings.maxTokens = parsed;
							await this.plugin.saveSettings();
						}
					})
			);

		new Setting(containerEl)
			.setName("Max Tool Iterations")
			.setDesc(
				"Safety limit on how many back-and-forth tool call rounds the agent may perform per user message."
			)
			.addText((text) =>
				text
					.setPlaceholder("8")
					.setValue(String(this.plugin.settings.maxToolIterations))
					.onChange(async (value) => {
						const parsed = parseInt(value, 10);
						if (!isNaN(parsed) && parsed > 0) {
							this.plugin.settings.maxToolIterations = parsed;
							await this.plugin.saveSettings();
						}
					})
			);

		new Setting(containerEl)
			.setName("Stream Response")
			.setDesc("Stream tokens as they are generated. Disable for servers without SSE support.")
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.streamResponse)
					.onChange(async (value) => {
						this.plugin.settings.streamResponse = value;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl).setName("Reset to defaults").addButton((btn) =>
			btn
				.setButtonText("Reset")
				.setWarning()
				.onClick(async () => {
					this.plugin.settings = { ...DEFAULT_SETTINGS };
					await this.plugin.saveSettings();
					this.display();
				})
		);
	}
}
