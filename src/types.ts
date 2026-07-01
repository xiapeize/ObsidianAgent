// Shared type definitions for the Local Agent plugin.

export interface LocalAgentSettings {
	apiBaseUrl: string;
	apiKey: string;
	model: string;
	systemPrompt: string;
	temperature: number;
	maxTokens: number;
	maxToolIterations: number;
	streamResponse: boolean;
}

export const DEFAULT_SETTINGS: LocalAgentSettings = {
	apiBaseUrl: "http://localhost:11434/v1",
	apiKey: "",
	model: "hermes",
	systemPrompt:
		"You are a helpful assistant running inside Obsidian. You can read, create, update and search the user's notes through tool calls. Always prefer tool calls over guessing file contents. When you modify notes, confirm what you changed in your reply.",
	temperature: 0.7,
	maxTokens: 2048,
	maxToolIterations: 8,
	streamResponse: true,
};

// OpenAI-compatible chat message types (subset).
export type ChatRole = "system" | "user" | "assistant" | "tool";

export interface FunctionCall {
	name: string;
	arguments: string;
}

export interface ToolCall {
	id: string;
	type: "function";
	function: FunctionCall;
}

export interface ChatMessage {
	role: ChatRole;
	content: string | null;
	tool_calls?: ToolCall[];
	tool_call_id?: string;
	name?: string;
}

export interface ToolDefinition {
	type: "function";
	function: {
		name: string;
		description: string;
		parameters: Record<string, unknown>;
	};
}

// A single tool execution result handed back to the model.
export interface ToolExecutionResult {
	id: string;
	name: string;
	result: string;
	isError: boolean;
}

// Roles used by the chat UI (kept separate from API roles).
export type UIRole = "user" | "assistant" | "tool" | "system";

export interface UIMessage {
	id: string;
	role: UIRole;
	content: string;
	toolName?: string;
	isError?: boolean;
	streaming?: boolean;
}
