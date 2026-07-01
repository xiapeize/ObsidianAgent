import { requestUrl } from "obsidian";
import type { App } from "obsidian";
import type { LocalAgentSettings, ChatMessage, ToolCall } from "./types";
import { TOOL_DEFINITIONS, executeTool } from "./tools";

export interface AgentEvent {
	type: "token" | "tool_call_start" | "tool_result" | "assistant_done" | "error";
	// For "token": accumulated delta text so the UI can append.
	token?: string;
	// For "tool_call_start": the tool call being executed.
	toolCall?: ToolCall;
	// For "tool_result": tool name + output summary.
	toolName?: string;
	toolResult?: string;
	isError?: boolean;
	// For "error".
	error?: string;
	// For "assistant_done": final assistant text of this round.
	text?: string;
}

export type AgentEventListener = (event: AgentEvent) => void;

export interface AgentRunOptions {
	signal?: AbortSignal;
	onEvent?: AgentEventListener;
}

interface StreamChoiceDelta {
	content?: string | null;
	tool_calls?: Array<{
		index: number;
		id?: string;
		type?: string;
		function?: { name?: string; arguments?: string };
	}>;
}

interface StreamChunk {
	choices?: Array<{
		delta?: StreamChoiceDelta;
		finish_reason?: string | null;
	}>;
}

interface NonStreamResponse {
	choices?: Array<{
		message?: {
			content?: string | null;
			tool_calls?: Array<{
				id: string;
				type: string;
				function: { name: string; arguments: string };
			}>;
		};
		finish_reason?: string;
	}>;
}

function buildHeaders(settings: LocalAgentSettings): Record<string, string> {
	const headers: Record<string, string> = {
		"Content-Type": "application/json",
	};
	if (settings.apiKey && settings.apiKey.trim().length > 0) {
		headers["Authorization"] = `Bearer ${settings.apiKey.trim()}`;
	}
	return headers;
}

function joinUrl(base: string, path: string): string {
	const trimmedBase = base.replace(/\/+$/, "");
	const trimmedPath = path.replace(/^\/+/, "");
	return `${trimmedBase}/${trimmedPath}`;
}

// Parses one SSE buffer text into individual "data:" payloads.
function parseSseBuffer(buffer: string): string[] {
	const payloads: string[] = [];
	const lines = buffer.split("\n");
	for (const line of lines) {
		const trimmed = line.trim();
		if (!trimmed.startsWith("data:")) continue;
		const data = trimmed.slice(5).trim();
		if (data.length === 0) continue;
		if (data === "[DONE]") continue;
		payloads.push(data);
	}
	return payloads;
}

export class Agent {
	private app: App;
	private settings: LocalAgentSettings;

	constructor(app: App, settings: LocalAgentSettings) {
		this.app = app;
		this.settings = settings;
	}

	updateSettings(settings: LocalAgentSettings): void {
		this.settings = settings;
	}

	// Runs a full agent turn for the given conversation (which must already
	// include the latest user message). Executes tool calls in a loop until the
	// model replies with plain text or the iteration cap is reached.
	async run(
		history: ChatMessage[],
		options: AgentRunOptions = {}
	): Promise<ChatMessage[]> {
		const { signal, onEvent } = options;
		const messages: ChatMessage[] = [
			{ role: "system", content: this.settings.systemPrompt },
			...history,
		];

		for (let iteration = 0; iteration < this.settings.maxToolIterations; iteration++) {
			if (signal?.aborted) {
				onEvent?.({ type: "error", error: "Request aborted." });
				return messages.slice(1);
			}

			const { text, toolCalls } = await this.complete(messages, signal, onEvent);

			const assistantMessage: ChatMessage = {
				role: "assistant",
				content: text,
				tool_calls: toolCalls && toolCalls.length > 0 ? toolCalls : undefined,
			};
			messages.push(assistantMessage);

			if (!toolCalls || toolCalls.length === 0) {
				onEvent?.({ type: "assistant_done", text: text ?? "" });
				return messages.slice(1);
			}

			// Execute each tool call sequentially for predictable vault mutations.
			for (const call of toolCalls) {
				if (signal?.aborted) {
					onEvent?.({ type: "error", error: "Request aborted during tool execution." });
					return messages.slice(1);
				}
				onEvent?.({ type: "tool_call_start", toolCall: call });
				const exec = await executeTool(call.function.name, call.function.arguments, {
					app: this.app,
				});
				onEvent?.({
					type: "tool_result",
					toolName: call.function.name,
					toolResult: exec.result,
					isError: exec.isError,
				});
				messages.push({
					role: "tool",
					content: exec.result,
					tool_call_id: call.id,
					name: call.function.name,
				});
			}
		}

		onEvent?.({
			type: "error",
			error: `Reached maximum tool iterations (${this.settings.maxToolIterations}). Stopping.`,
		});
		return messages.slice(1);
	}

	// Performs a single completion (streaming or not) and returns the assistant
	// text plus any tool calls.
	private async complete(
		messages: ChatMessage[],
		signal: AbortSignal | undefined,
		onEvent?: AgentEventListener
	): Promise<{ text: string; toolCalls?: ToolCall[] }> {
		const body = {
			model: this.settings.model,
			messages,
			tools: TOOL_DEFINITIONS,
			temperature: this.settings.temperature,
			max_tokens: this.settings.maxTokens,
			stream: this.settings.streamResponse,
		};

		const url = joinUrl(this.settings.apiBaseUrl, "chat/completions");

		if (this.settings.streamResponse) {
			return this.completeStreaming(url, body, signal, onEvent);
		}
		return this.completeNonStreaming(url, body, signal);
	}

	private async completeStreaming(
		url: string,
		body: unknown,
		signal: AbortSignal | undefined,
		onEvent?: AgentEventListener
	): Promise<{ text: string; toolCalls?: ToolCall[] }> {
		// Use native fetch (available in Obsidian's Electron runtime) for real
		// SSE streaming; requestUrl buffers the whole response.
		const response = await fetch(url, {
			method: "POST",
			headers: buildHeaders(this.settings),
			body: JSON.stringify(body),
			signal,
		});

		if (!response.ok || !response.body) {
			const errText = await response.text().catch(() => "");
			throw new Error(`API request failed (${response.status}): ${this.extractError(errText)}`);
		}

		const reader = response.body.getReader();
		const decoder = new TextDecoder();
		let buffer = "";
		let text = "";
		const toolCallMap = new Map<number, ToolCall>();

		while (true) {
			if (signal?.aborted) {
				try {
					await reader.cancel();
				} catch {
					// ignore
				}
				break;
			}
			const { done, value } = await reader.read();
			if (done) break;
			buffer += decoder.decode(value, { stream: true });

			// Process complete SSE events (separated by blank lines).
			let sepIndex: number;
			while ((sepIndex = buffer.indexOf("\n\n")) !== -1) {
				const eventBlock = buffer.slice(0, sepIndex);
				buffer = buffer.slice(sepIndex + 2);
				const payloads = parseSseBuffer(eventBlock);
				for (const payload of payloads) {
					this.applyStreamPayload(payload, toolCallMap, (token) => {
						text += token;
						onEvent?.({ type: "token", token });
					});
				}
			}
		}

		// Flush any trailing buffered data.
		if (buffer.length > 0) {
			const payloads = parseSseBuffer(buffer);
			for (const payload of payloads) {
				this.applyStreamPayload(payload, toolCallMap, (token) => {
					text += token;
					onEvent?.({ type: "token", token });
				});
			}
		}

		const toolCalls = toolCallMap.size > 0 ? Array.from(toolCallMap.values()) : undefined;
		// Ensure every tool call has a stable id; some servers omit it on stream.
		if (toolCalls) {
			toolCalls.forEach((tc, idx) => {
				if (!tc.id) tc.id = `call_${idx}_${Date.now()}`;
			});
		}
		return { text, toolCalls };
	}

	private applyStreamPayload(
		payload: string,
		toolCallMap: Map<number, ToolCall>,
		onToken: (token: string) => void
	): void {
		let chunk: StreamChunk;
		try {
			chunk = JSON.parse(payload) as StreamChunk;
		} catch {
			return;
		}
		const choice = chunk.choices?.[0];
		if (!choice) return;
		const delta = choice.delta;
		if (delta?.content) {
			onToken(delta.content);
		}
		if (delta?.tool_calls) {
			for (const partial of delta.tool_calls) {
				const existing = toolCallMap.get(partial.index);
				const id = existing?.id ?? partial.id ?? "";
				const name = existing?.function.name ?? partial.function?.name ?? "";
				const args =
					(existing?.function.arguments ?? "") + (partial.function?.arguments ?? "");
				toolCallMap.set(partial.index, {
					id,
					type: "function",
					function: { name, arguments: args },
				});
			}
		}
	}

	private async completeNonStreaming(
		url: string,
		body: unknown,
		signal: AbortSignal | undefined
	): Promise<{ text: string; toolCalls?: ToolCall[] }> {
		if (signal?.aborted) throw new Error("Request aborted.");

		const response = await requestUrl({
			url,
			method: "POST",
			headers: buildHeaders(this.settings),
			contentType: "application/json",
			body: JSON.stringify(body),
			throw: false,
		});

		if (response.status >= 400) {
			const errText = this.extractError(response.text);
			throw new Error(`API request failed (${response.status}): ${errText}`);
		}

		const data = response.json as NonStreamResponse;
		const message = data.choices?.[0]?.message;
		const text = message?.content ?? "";
		const rawToolCalls = message?.tool_calls;
		const toolCalls: ToolCall[] | undefined = rawToolCalls?.map((tc) => ({
			id: tc.id,
			type: "function",
			function: { name: tc.function.name, arguments: tc.function.arguments },
		}));
		return { text, toolCalls };
	}

	private extractError(body: string): string {
		if (!body) return "Unknown error.";
		try {
			const parsed = JSON.parse(body) as { error?: { message?: string } | string };
			if (typeof parsed.error === "string") return parsed.error;
			if (parsed.error?.message) return parsed.error.message;
		} catch {
			// fall through
		}
		return body.slice(0, 300);
	}
}
