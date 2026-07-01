import { App, TFile, TFolder, normalizePath } from "obsidian";
import type { ToolDefinition } from "./types";

// JSON-schema style parameter definitions exposed to the model.
export const TOOL_DEFINITIONS: ToolDefinition[] = [
	{
		type: "function",
		function: {
			name: "read_note",
			description:
				"Read the full text content of a note in the vault. Use a vault-relative path such as 'folder/note.md'.",
			parameters: {
				type: "object",
				properties: {
					path: {
						type: "string",
						description: "Vault-relative path to the note, e.g. 'Daily/2024-01-01.md'.",
					},
				},
				required: ["path"],
			},
		},
	},
	{
		type: "function",
		function: {
			name: "create_note",
			description:
				"Create a new note with the given content. Fails if the note already exists. Use a vault-relative path.",
			parameters: {
				type: "object",
				properties: {
					path: {
						type: "string",
						description: "Vault-relative path for the new note, e.g. 'Ideas/brainstorm.md'.",
					},
					content: {
						type: "string",
						description: "Full text content to write into the new note.",
					},
				},
				required: ["path", "content"],
			},
		},
	},
	{
		type: "function",
		function: {
			name: "update_note",
			description:
				"Overwrite an existing note with new content. Use this to replace the entire content of a note.",
			parameters: {
				type: "object",
				properties: {
					path: {
						type: "string",
						description: "Vault-relative path to the note to update.",
					},
					content: {
						type: "string",
						description: "New full text content for the note.",
					},
				},
				required: ["path", "content"],
			},
		},
	},
	{
		type: "function",
		function: {
			name: "append_to_note",
			description: "Append text to the end of an existing note.",
			parameters: {
				type: "object",
				properties: {
					path: {
						type: "string",
						description: "Vault-relative path to the note to append to.",
					},
					content: {
						type: "string",
						description: "Text to append at the end of the note.",
					},
				},
				required: ["path", "content"],
			},
		},
	},
	{
		type: "function",
		function: {
			name: "search_notes",
			description:
				"Search the vault for notes whose content matches the query. Returns up to 20 matches with path and a short snippet.",
			parameters: {
				type: "object",
				properties: {
					query: {
						type: "string",
						description: "Plain text search query.",
					},
				},
				required: ["query"],
			},
		},
	},
	{
		type: "function",
		function: {
			name: "list_notes",
			description:
				"List notes (and folders) under a given folder. Pass an empty string to list the vault root.",
			parameters: {
				type: "object",
				properties: {
					folder: {
						type: "string",
						description: "Vault-relative folder path. Use '' for the root.",
					},
				},
				required: ["folder"],
			},
		},
	},
];

export interface ToolContext {
	app: App;
}

interface ParsedArgs {
	[key: string]: unknown;
}

function parseArgs(raw: string): ParsedArgs {
	try {
		return JSON.parse(raw) as ParsedArgs;
	} catch (err) {
		throw new Error("Tool arguments are not valid JSON: " + (err as Error).message);
	}
}

function getString(args: ParsedArgs, key: string): string {
	const value = args[key];
	if (typeof value !== "string") {
		throw new Error(`Missing or non-string parameter '${key}'.`);
	}
	return value;
}

async function getFileByPath(app: App, path: string): Promise<TFile> {
	const normalized = normalizePath(path);
	const abstractFile = app.vault.getAbstractFileByPath(normalized);
	if (!abstractFile) {
		throw new Error(`Note not found: ${normalized}`);
	}
	if (!(abstractFile instanceof TFile)) {
		throw new Error(`Path is not a file: ${normalized}`);
	}
	return abstractFile;
}

async function ensureFolderExists(app: App, path: string): Promise<void> {
	const folderPart = path.split("/").slice(0, -1).join("/");
	if (!folderPart) return;
	const normalized = normalizePath(folderPart);
	const existing = app.vault.getAbstractFileByPath(normalized);
	if (existing) {
		if (!(existing instanceof TFolder)) {
			throw new Error(`Cannot create folder; a file already exists at ${normalized}.`);
		}
		return;
	}
	try {
		await app.vault.createFolder(normalized);
	} catch (err) {
		// Folder may have been created concurrently; ignore that case.
		if (!app.vault.getAbstractFileByPath(normalized)) {
			throw new Error(`Failed to create folder ${normalized}: ${(err as Error).message}`);
		}
	}
}

export async function executeTool(
	name: string,
	rawArgs: string,
	ctx: ToolContext
): Promise<{ result: string; isError: boolean }> {
	const args = parseArgs(rawArgs);

	try {
		switch (name) {
			case "read_note": {
				const path = getString(args, "path");
				const file = await getFileByPath(ctx.app, path);
				const content = await ctx.app.vault.read(file);
				return {
					result: JSON.stringify({ path: file.path, content, length: content.length }),
					isError: false,
				};
			}
			case "create_note": {
				const path = getString(args, "path");
				const content = getString(args, "content");
				const normalized = normalizePath(path);
				if (ctx.app.vault.getAbstractFileByPath(normalized)) {
					throw new Error(`A note already exists at ${normalized}. Use update_note instead.`);
				}
				await ensureFolderExists(ctx.app, normalized);
				const created = await ctx.app.vault.create(normalized, content);
				return {
					result: JSON.stringify({ path: created.path, created: true, length: content.length }),
					isError: false,
				};
			}
			case "update_note": {
				const path = getString(args, "path");
				const content = getString(args, "content");
				const file = await getFileByPath(ctx.app, path);
				await ctx.app.vault.modify(file, content);
				return {
					result: JSON.stringify({ path: file.path, updated: true, length: content.length }),
					isError: false,
				};
			}
			case "append_to_note": {
				const path = getString(args, "path");
				const content = getString(args, "content");
				const file = await getFileByPath(ctx.app, path);
				const existing = await ctx.app.vault.read(file);
				const separator = existing.length > 0 && !existing.endsWith("\n") ? "\n" : "";
				const next = existing + separator + content;
				await ctx.app.vault.modify(file, next);
				return {
					result: JSON.stringify({ path: file.path, appended: true, newLength: next.length }),
					isError: false,
				};
			}
			case "search_notes": {
				const query = getString(args, "query");
				const lowered = query.toLowerCase();
				const matches: Array<{ path: string; snippet: string }> = [];
				for (const file of ctx.app.vault.getMarkdownFiles()) {
					if (matches.length >= 20) break;
					const text = await ctx.app.vault.read(file);
					const idx = text.toLowerCase().indexOf(lowered);
					if (idx === -1) continue;
					const start = Math.max(0, idx - 60);
					const end = Math.min(text.length, idx + query.length + 60);
					const snippet = text.slice(start, end).replace(/\s+/g, " ").trim();
					matches.push({ path: file.path, snippet });
				}
				return {
					result: JSON.stringify({ query, count: matches.length, matches }),
					isError: false,
				};
			}
			case "list_notes": {
				const folder = typeof args.folder === "string" ? (args.folder as string) : "";
				const normalized = folder ? normalizePath(folder) : "/";
				const abstract = normalized === "/" ? ctx.app.vault.getRoot() : ctx.app.vault.getAbstractFileByPath(normalized);
				if (!abstract) {
					throw new Error(`Folder not found: ${normalized}`);
				}
				if (!(abstract instanceof TFolder)) {
					throw new Error(`Path is not a folder: ${normalized}`);
				}
				const entries = abstract.children.map((child) => ({
					name: child.name,
					path: child.path,
					type: child instanceof TFolder ? "folder" : "file",
				}));
				return {
					result: JSON.stringify({ folder: abstract.path, count: entries.length, entries }),
					isError: false,
				};
			}
			default:
				return { result: `Unknown tool: ${name}`, isError: true };
		}
	} catch (err) {
		return { result: (err as Error).message, isError: true };
	}
}
