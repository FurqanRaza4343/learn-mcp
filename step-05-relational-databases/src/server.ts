import { McpServer, type McpRequestContext } from "@modelcontextprotocol/server";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { ROLES } from "./auth-core.ts";
import type { Caller } from "./identity.ts";
import { listCompanyMembers, listCompanyMembersInput, listCompanyMembersOutput } from "./members.ts";
import {
	answerInput,
	answerOutput,
	answerQuestion,
	compareDesigns,
	compareInput,
	compareOutput,
	describeInput,
	describeOutput,
	describeSchema,
	type Table,
} from "./sales.ts";
import { withClient } from "./db.ts";

// The verified caller is handed over by src/index.ts, inside authInfo, after the token and the
// company membership have been checked. Without it no server is built at all.
function callerFrom(ctx: McpRequestContext): Caller {
	const candidate = ctx.authInfo?.extra?.["caller"];
	if (
		typeof candidate === "object" &&
		candidate !== null &&
		"userId" in candidate &&
		"orgId" in candidate &&
		"role" in candidate &&
		typeof candidate.userId === "string" &&
		typeof candidate.orgId === "string" &&
		typeof candidate.role === "string" &&
		(ROLES as readonly string[]).includes(candidate.role)
	) {
		return { userId: candidate.userId, orgId: candidate.orgId, role: candidate.role as Caller["role"] };
	}
	throw new Error("createServer was called without a verified caller.");
}

// Annotations are hints that tell the host what a tool does, so it can decide when to ask the
// user first. They are not a lock: the server still has to behave.
const readsOnly = {
	readOnlyHint: true,
	destructiveHint: false,
	idempotentHint: true,
	openWorldHint: false,
};

// An error the model can read and act on, instead of an exception it cannot.
function failure(message: string) {
	return { content: [{ type: "text" as const, text: message }], isError: true };
}

// A short text copy of a result, for hosts that only read text.
function toText(table: Table): string {
	if (table.rows.length === 0) return "No rows: your company has no sales that match this question.";
	const lines = table.rows.map((row) => table.columns.map((column) => row[column] ?? "-").join(" | "));
	return [table.columns.join(" | "), ...lines].join("\n");
}

// Runs one tool against the database. A failure becomes a message the model can act on, and the
// details (which may name hosts or tables) stay in the server's log.
async function withDatabase<T>(work: Parameters<typeof withClient<T>>[0], reply: (value: T) => { text: string; data: object }) {
	try {
		const { text, data } = reply(await withClient(work));
		return { content: [{ type: "text" as const, text }], structuredContent: data as Record<string, unknown> };
	} catch (error) {
		console.error("Sales query failed:", error);
		return failure("The sales database did not answer. Wait a moment and try again.");
	}
}

// createMcpHandler calls this for EVERY request. A fresh McpServer each time means nothing one
// caller sends can be seen by another, and any copy of the Worker can answer any request.
// The caller of THIS request is captured below and lives only as long as this one server does.
// Never keep a server, a user or a request in a variable outside this function.
export function createServer(ctx: McpRequestContext): McpServer {
	const server = new McpServer({ name: "learn-mcp-step-05", version: "1.0.0" });

	// Who is calling: user and company from the verified token, role from the database.
	// Every tool below acts for this person and nobody else.
	const caller = callerFrom(ctx);

	server.registerTool(
		"describe_schema",
		{
			title: "Describe the sales database",
			description:
				"List the sales tables with their columns and keys. Use it when the user asks how the data is organised, why it is split into tables, or what can be asked about. It returns the design only, no sales rows, and changes nothing.",
			inputSchema: describeInput,
			outputSchema: describeOutput,
			annotations: readsOnly,
		},
		async () =>
			withDatabase(describeSchema, (result) => ({
				text: result.tables
					.map((t) => `${t.name}(${t.columns.map((c) => c.name).join(", ")}) ${t.keys.join("; ")}`)
					.join("\n"),
				data: result,
			})),
	);

	server.registerTool(
		"answer_business_question",
		{
			title: "Answer a sales question",
			description:
				"Answer a question about your company's sales: revenue by month, category or city, top products, best or inactive customers, order counts, average order value and recent orders. Use it for any question about sales figures, and do not guess figures yourself. It changes nothing.",
			inputSchema: answerInput,
			outputSchema: answerOutput,
			annotations: readsOnly,
		},
		async ({ question }) =>
			withDatabase(
				(client) => answerQuestion(client, caller.orgId, question),
				(result) => ({ text: toText(result), data: result }),
			),
	);

	server.registerTool(
		"compare_designs",
		{
			title: "Compare the spreadsheet with the database",
			description:
				"Run one question against the old one-sheet design and against the normalized tables, and list the problems of the old design. Use it when the user asks why the old spreadsheet gave wrong or conflicting answers, or why the data is split into tables. For ordinary sales questions use answer_business_question. It changes nothing.",
			inputSchema: compareInput,
			outputSchema: compareOutput,
			annotations: readsOnly,
		},
		async ({ question }) =>
			withDatabase(
				(client) => compareDesigns(client, caller.orgId, question),
				(result) => ({
					text: [
						`Old spreadsheet:\n${toText(result.flat)}`,
						`Normalized tables:\n${toText(result.normalized)}`,
						...result.anomalies,
					].join("\n\n"),
					data: result,
				}),
			),
	);

	// ---- an admin-only tool: the role decides, and the role comes from the database ----
	server.registerTool(
		"list_company_members",
		{
			title: "List company members",
			description:
				"List everyone who belongs to your company, with their name, e-mail address and role (admin or member). Only company admins may use it; a member gets a 403 error. Use it when an admin asks who is in the company or who can see what. It changes nothing.",
			inputSchema: listCompanyMembersInput,
			outputSchema: listCompanyMembersOutput,
			annotations: readsOnly,
		},
		async () => {
			// The check is on the server, and it uses the role read from the database for this
			// very request. The model cannot talk its way past it: there is no argument to change.
			if (caller.role !== "admin") {
				return failure(
					"403 Forbidden: only admins of your company can list its members, and your role is member. Ask a company admin.",
				);
			}
			const result = await listCompanyMembers(env.DB, caller.orgId);
			const lines = result.members.map((member) => `- ${member.name} <${member.email}> (${member.role})`);
			return {
				content: [
					{ type: "text", text: `${result.company}: ${result.members.length} member(s)\n${lines.join("\n")}` },
				],
				structuredContent: result,
			};
		},
	);

	return server;
}
