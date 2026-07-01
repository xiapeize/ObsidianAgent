import { ItemView, WorkspaceLeaf, setIcon } from "obsidian";
import type { App } from "obsidian";
import type { LocalAgentSettings, ChatMessage, UIMessage } from "./types";
import { Agent } from "./agent";
import type { AgentEvent } from "./agent";

export const CHAT_VIEW_TYPE = "local-agent-chat-view";

function makeId(): string {
	return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

function escapeHtml(text: string): string {
	return text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&#039;");
}

// Minimal markdown-ish renderer: headings, bold/italic, inline code, code
// blocks, line breaks. Intentionally simple to avoid pulling a dependency.
function renderMarkdown(text: string): string {
	let html = escapeHtml(text);

	// Fenced code blocks.
	html = html.replace(/```([\s\S]*?)```/g, (_m, code) => {
		return `<pre class="agent-code-block"><code>${code.replace(/^\n/, "")}</code></pre>`;
	});

	// Headings.
	html = html.replace(/^###\s+(.*)$/gm, '<h4 class="agent-md-h">$1</h4>');
	html = html.replace(/^##\s+(.*)$/gm, '<h3 class="agent-md-h">$1</h3>');
	html = html.replace(/^#\s+(.*)$/gm, '<h2 class="agent-md-h">$1</h2>');

	// Bold and inline code.
	html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
	html = html.replace(/`([^`]+)`/g, '<code class="agent-md-code">$1</code>');

	// Line breaks.
	html = html.replace(/\n/g, "<br/>");

	return html;
}

export class ChatView extends ItemView {
	private agent: Agent;
	private settings: LocalAgentSettings;
	private messagesEl!: HTMLElement;
	private inputEl!: HTMLTextAreaElement;
	private sendBtn!: HTMLButtonElement;
	private stopBtn!: HTMLButtonElement;
	private statusEl!: HTMLElement;

	// Conversation maintained in API message format.
	private conversation: ChatMessage[] = [];
	// UI messages for re-render.
	private uiMessages: UIMessage[] = [];
	private currentAssistantId: string | null = null;
	private currentAssistantText = "";
	private abortController: AbortController | null = null;
	private isRunning = false;

	constructor(leaf: WorkspaceLeaf, app: App, settings: LocalAgentSettings) {
		super(leaf);
		this.app = app;
		this.settings = settings;
		this.agent = new Agent(app, settings);
	}

	getViewType(): string {
		return CHAT_VIEW_TYPE;
	}

	getDisplayText(): string {
		return "Local Agent";
	}

	getIcon(): string {
		return "bot";
	}

	updateSettings(settings: LocalAgentSettings): void {
		this.settings = settings;
		this.agent.updateSettings(settings);
	}

	async onOpen(): Promise<void> {
		const container = this.containerEl.children[1] as HTMLElement;
		container.empty();
		container.addClass("local-agent-view");

		const headerEl = container.createDiv({ cls: "agent-header" });
		headerEl.createEl("span", { text: "Local Agent", cls: "agent-title" });
		this.statusEl = headerEl.createDiv({ cls: "agent-status" });
		this.statusEl.textContent = `model: ${this.settings.model || "(unset)"}`;
		const clearBtn = headerEl.createDiv({ cls: "agent-clear-btn" });
		setIcon(clearBtn, "trash");
		clearBtn.addEventListener("click", () => this.clearConversation());

		this.messagesEl = container.createDiv({ cls: "agent-messages" });

		const inputWrap = container.createDiv({ cls: "agent-input-wrap" });
		this.inputEl = inputWrap.createEl("textarea", {
			cls: "agent-input",
			attr: { placeholder: "Message the agent... (Enter to send, Shift+Enter for newline)", rows: "2" },
		}) as HTMLTextAreaElement;
		this.inputEl.addEventListener("keydown", (e: KeyboardEvent) => {
			if (e.key === "Enter" && !e.shiftKey) {
				e.preventDefault();
				this.handleSend();
			}
		});

		const btnWrap = inputWrap.createDiv({ cls: "agent-btn-wrap" });
		this.sendBtn = btnWrap.createEl("button", { text: "Send", cls: "agent-send-btn" });
		this.sendBtn.addEventListener("click", () => this.handleSend());
		this.stopBtn = btnWrap.createEl("button", { text: "Stop", cls: "agent-stop-btn" });
		this.stopBtn.style.display = "none";
		this.stopBtn.addEventListener("click", () => this.handleStop());

		this.renderMessages();
		this.updateButtonState();
	}

	async onClose(): Promise<void> {
		this.handleStop();
	}

	private renderMessages(): void {
		this.messagesEl.empty();
		if (this.uiMessages.length === 0) {
			const hint = this.messagesEl.createDiv({ cls: "agent-empty-hint" });
			hint.textContent =
				"Ask the agent to read, create, update or search your notes. It will use tools to act on your vault.";
			return;
		}
		for (const msg of this.uiMessages) {
			this.appendMessageEl(msg);
		}
	}

	private appendMessageEl(msg: UIMessage): void {
		const row = this.messagesEl.createDiv({ cls: `agent-msg agent-msg-${msg.role}` });
		const bubble = row.createDiv({ cls: "agent-bubble" });

		if (msg.role === "tool") {
			const label = bubble.createDiv({ cls: "agent-tool-label" });
			label.textContent = `tool: ${msg.toolName ?? "unknown"}`;
			const body = bubble.createDiv({ cls: "agent-tool-body" });
			if (msg.isError) {
				body.addClass("is-error");
			}
			body.textContent = msg.content;
			return;
		}

		if (msg.role === "assistant") {
			const label = bubble.createDiv({ cls: "agent-assistant-label" });
			label.textContent = "agent";
		}

		const content = bubble.createDiv({ cls: "agent-content" });
		if (msg.id === this.currentAssistantId && msg.streaming) {
			content.innerHTML = renderMarkdown(msg.content) + '<span class="agent-cursor"></span>';
		} else {
			content.innerHTML = renderMarkdown(msg.content);
		}
		if (msg.isError) {
			content.addClass("is-error");
		}
	}

	private scrollToEnd(): void {
		this.messagesEl.scrollTop = this.messagesEl.scrollHeight;
	}

	private updateButtonState(): void {
		this.sendBtn.style.display = this.isRunning ? "none" : "";
		this.stopBtn.style.display = this.isRunning ? "" : "none";
		this.inputEl.disabled = this.isRunning;
	}

	private setStatus(text: string): void {
		this.statusEl.textContent = text;
	}

	private clearConversation(): void {
		if (this.isRunning) {
			this.handleStop();
		}
		this.conversation = [];
		this.uiMessages = [];
		this.currentAssistantId = null;
		this.currentAssistantText = "";
		this.renderMessages();
		this.setStatus(`model: ${this.settings.model || "(unset)"}`);
	}

	private async handleSend(): Promise<void> {
		const text = this.inputEl.value.trim();
		if (!text || this.isRunning) return;

		this.inputEl.value = "";
		this.conversation.push({ role: "user", content: text });
		this.uiMessages.push({ id: makeId(), role: "user", content: text });
		this.renderMessages();
		this.scrollToEnd();

		await this.runAgent();
	}

	private handleStop(): void {
		if (this.abortController) {
			this.abortController.abort();
			this.abortController = null;
		}
		this.finalizeStreamingAssistant();
		this.isRunning = false;
		this.updateButtonState();
		this.setStatus(`model: ${this.settings.model || "(unset)"} (stopped)`);
	}

	private async runAgent(): Promise<void> {
		this.isRunning = true;
		this.updateButtonState();
		this.setStatus("thinking...");

		// Create a placeholder assistant message that we mutate as tokens arrive.
		const assistantId = makeId();
		this.currentAssistantId = assistantId;
		this.currentAssistantText = "";
		this.uiMessages.push({
			id: assistantId,
			role: "assistant",
			content: "",
			streaming: true,
		});
		this.appendMessageEl(this.uiMessages[this.uiMessages.length - 1]);
		this.scrollToEnd();

		this.abortController = new AbortController();

		try {
			const updated = await this.agent.run(this.conversation, {
				signal: this.abortController.signal,
				onEvent: (event) => this.handleAgentEvent(event, assistantId),
			});
			// Replace conversation with the agent's authoritative history
			// (includes tool messages and assistant tool-call messages).
			this.conversation = updated;
			this.finalizeStreamingAssistant();
		} catch (err) {
			this.finalizeStreamingAssistant();
			const message = (err as Error).message || String(err);
			this.uiMessages.push({
				id: makeId(),
				role: "system",
				content: `Error: ${message}`,
				isError: true,
			});
			this.appendMessageEl(this.uiMessages[this.uiMessages.length - 1]);
		} finally {
			this.abortController = null;
			this.isRunning = false;
			this.updateButtonState();
			this.setStatus(`model: ${this.settings.model || "(unset)"}`);
			this.scrollToEnd();
		}
	}

	private handleAgentEvent(event: AgentEvent, assistantId: string): void {
		switch (event.type) {
			case "token": {
				if (event.token) {
					this.currentAssistantText += event.token;
					this.updateStreamingAssistant(assistantId);
				}
				break;
			}
			case "tool_call_start": {
				// Close out the current assistant streaming bubble before showing
				// the tool call so the flow reads naturally.
				this.finalizeStreamingAssistant();
				const call = event.toolCall;
				const summary = call
					? `${call.function.name}(${this.shortenArgs(call.function.arguments)})`
					: "tool call";
				this.uiMessages.push({
					id: makeId(),
					role: "tool",
					content: `calling ${summary}...`,
					toolName: call?.function.name,
				});
				this.appendMessageEl(this.uiMessages[this.uiMessages.length - 1]);
				this.scrollToEnd();
				break;
			}
			case "tool_result": {
				const result = event.toolResult ?? "";
				this.uiMessages.push({
					id: makeId(),
					role: "tool",
					content: this.shortenResult(result),
					toolName: event.toolName,
					isError: event.isError,
				});
				this.appendMessageEl(this.uiMessages[this.uiMessages.length - 1]);
				this.scrollToEnd();
				// Open a fresh assistant streaming bubble for the follow-up reply.
				this.startNewStreamingAssistant();
				break;
			}
			case "assistant_done": {
				// If the final text differs from what we streamed (e.g.
				// non-streaming mode), update the bubble.
				if (event.text && event.text !== this.currentAssistantText) {
					this.currentAssistantText = event.text;
					this.updateStreamingAssistant(assistantId);
				}
				this.finalizeStreamingAssistant();
				break;
			}
			case "error": {
				this.finalizeStreamingAssistant();
				this.uiMessages.push({
					id: makeId(),
					role: "system",
					content: event.error ?? "Unknown error",
					isError: true,
				});
				this.appendMessageEl(this.uiMessages[this.uiMessages.length - 1]);
				this.scrollToEnd();
				break;
			}
		}
	}

	private startNewStreamingAssistant(): void {
		const id = makeId();
		this.currentAssistantId = id;
		this.currentAssistantText = "";
		this.uiMessages.push({ id, role: "assistant", content: "", streaming: true });
		this.appendMessageEl(this.uiMessages[this.uiMessages.length - 1]);
	}

	private updateStreamingAssistant(id: string): void {
		const msg = this.uiMessages.find((m) => m.id === id);
		if (!msg) return;
		msg.content = this.currentAssistantText;
		// Re-render just the last assistant bubble's content for performance.
		const bubbles = this.messagesEl.querySelectorAll(".agent-msg-assistant .agent-content");
		const last = bubbles[bubbles.length - 1] as HTMLElement | undefined;
		if (last) {
			last.innerHTML = renderMarkdown(msg.content) + '<span class="agent-cursor"></span>';
		}
		this.scrollToEnd();
	}

	private finalizeStreamingAssistant(): void {
		const id = this.currentAssistantId;
		if (!id) return;
		const msg = this.uiMessages.find((m) => m.id === id);
		if (msg) {
			msg.streaming = false;
			msg.content = this.currentAssistantText;
			const bubbles = this.messagesEl.querySelectorAll(".agent-msg-assistant .agent-content");
			const last = bubbles[bubbles.length - 1] as HTMLElement | undefined;
			if (last) {
				last.innerHTML = renderMarkdown(msg.content);
			}
		}
		this.currentAssistantId = null;
		this.currentAssistantText = "";
	}

	private shortenArgs(args: string): string {
		if (!args) return "";
		const trimmed = args.length > 60 ? args.slice(0, 60) + "..." : args;
		return trimmed.replace(/\s+/g, " ");
	}

	private shortenResult(result: string): string {
		if (!result) return "";
		const max = 500;
		return result.length > max ? result.slice(0, max) + `\n... (+${result.length - max} chars)` : result;
	}
}
