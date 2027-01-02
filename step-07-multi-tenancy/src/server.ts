import { McpServer, type McpRequestContext } from "@modelcontextprotocol/server";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { auth } from "./auth.ts";
import { ROLES } from "./auth-core.ts";
import {
	inviteMember,
	inviteMemberInput,
	inviteMemberOutput,
	listCompanyMembers,
	listCompanyMembersInput,
	listCompanyMembersOutput,
	listMyCompanies,
	listMyCompaniesInput,
	listMyCompaniesOutput,
	removeMember,
	removeMemberInput,
	removeMemberOutput,
} from "./members.ts";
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
import { forTenant } from "./router.ts";
import { getSettingsInput, readSettings, settingsOutput, updateSettings, updateSettingsInput } from "./settings.ts";
import type { TenantContext } from "./tenant.ts";
import {
	ToolError,
	createOrder,
	createOrderInput,
	createOrderOutput,
	listOrders,
	listOrdersInput,
	listOrdersOutput,
	salesSummary,
	summaryInput,
	summaryOutput,
} from "./orders.ts";

// The tenant context is resolved once per request (src/router.ts) and handed over by
// src/index.ts inside authInfo. Without it no server is built at all.
function tenantFrom(ctx: McpRequestContext): TenantContext {
	const candidate = ctx.authInfo?.extra?.["tenant"] as Partial<TenantContext> | undefined;
	if (
		typeof candidate?.userId === "string" &&
		typeof candidate.orgId === "string" &&
		(ROLES as readonly string[]).includes(candidate.role ?? "") &&
		(candidate.tier === "shared" || candidate.tier === "enterprise") &&
		typeof candidate.binding === "string"
	) {
		return candidate as TenantContext;
	}
	throw new Error("createServer was called without a verified tenant.");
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
async function withDatabase<T>(
	tenant: TenantContext,
	work: Parameters<typeof forTenant<T>>[1],
	reply: (value: T) => { text: string; data: object },
) {
	try {
		const { text, data } = reply(await forTenant(tenant, work));
		return { content: [{ type: "text" as const, text }], structuredContent: data as Record<string, unknown> };
	} catch (error) {
		if (error instanceof ToolError) return failure(error.message);
		// Only the error's code: a database message can quote the values of a row.
		console.error("Sales query failed:", (error as { code?: string }).code ?? (error as Error).name);
		return failure("The sales database did not answer. Wait a moment and try again.");
	}
}

// createMcpHandler calls this for EVERY request. A fresh McpServer each time means nothing one
// caller sends can be seen by another, and any copy of the Worker can answer any request.
// The caller of THIS request is captured below and lives only as long as this one server does.
// Never keep a server, a user or a request in a variable outside this function.
export function createServer(ctx: McpRequestContext): McpServer {
	const server = new McpServer({ name: "learn-mcp-step-07", version: "1.0.0" });

	// Who is calling: user and company from the verified token, role from the database.
	// Every tool below acts for this person and nobody else.
	const tenant = tenantFrom(ctx);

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
			withDatabase(tenant, describeSchema, (result) => ({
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
				tenant,
				(client) => answerQuestion(client, tenant.orgId, question),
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
				tenant,
				(client) => compareDesigns(client, tenant.orgId, question),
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

	server.registerTool(
		"list_orders",
		{
			title: "List orders",
			description:
				"List your company's orders, newest first, one page at a time, with optional filters for dates, customer and product. Use it to look at individual orders; for totals use get_sales_summary. If the result has nextCursor, pass it back to get the next page. It changes nothing.",
			inputSchema: listOrdersInput,
			outputSchema: listOrdersOutput,
			annotations: readsOnly,
		},
		async (args) =>
			withDatabase(
				tenant,
				(client) => listOrders(client, tenant.orgId, args),
				(result) => ({
					text: [
						...result.orders.map((o) => `#${o.order_id} | ${o.order_date} | ${o.customer} | ${o.total}`),
						result.orders.length === 0 ? "No orders match." : "",
						result.nextCursor ? `More orders: call list_orders with cursor "${result.nextCursor}".` : "",
					].filter(Boolean).join("\n"),
					data: result,
				}),
			),
	);

	server.registerTool(
		"get_sales_summary",
		{
			title: "Summarize sales",
			description:
				"Total your company's sales by month, by product or by customer, optionally between two dates. Use it for totals and rankings over a period, and to find the exact names of customers and products before create_order. It changes nothing.",
			inputSchema: summaryInput,
			outputSchema: summaryOutput,
			annotations: readsOnly,
		},
		async (args) =>
			withDatabase(
				tenant,
				(client) => salesSummary(client, tenant.orgId, args),
				(result) => ({
					text: result.rows.map((row) => `${row.name} | ${row.orders} order(s) | ${row.revenue}`).join("\n") || "No sales in that period.",
					data: result,
				}),
			),
	);

	server.registerTool(
		"create_order",
		{
			title: "Create an order",
			description:
				"Record a new sales order dated today for an existing customer, with one or more existing products and quantities. Prices come from the product catalog. Use it only when the user clearly asks to create or place an order, and confirm the customer, products and quantities with them first. Every call creates another order.",
			inputSchema: createOrderInput,
			outputSchema: createOrderOutput,
			annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
		},
		async (args) =>
			withDatabase(
				tenant,
				(client) => createOrder(client, tenant.orgId, tenant.userId, args),
				(result) => ({
					text: `Created order #${result.order_id} for ${result.customer}, total ${result.total}.`,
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
			if (tenant.role !== "admin") {
				return failure(
					"403 Forbidden: only admins of your company can list its members, and your role is member. Ask a company admin.",
				);
			}
			const result = await listCompanyMembers(env.DB, tenant.orgId);
			const lines = result.members.map((member) => `- ${member.name} <${member.email}> (${member.role})`);
			return {
				content: [
					{ type: "text", text: `${result.company}: ${result.members.length} member(s)\n${lines.join("\n")}` },
				],
				structuredContent: result,
			};
		},
	);

	// ---- the company itself --------------------------------------------------------------------
	const writes = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };
	const reply = (data: object, text: string) => ({
		content: [{ type: "text" as const, text }],
		structuredContent: data as Record<string, unknown>,
	});
	// Runs a company tool. A ToolError is shown to the model; anything else stays in the log.
	async function guarded(work: () => Promise<ReturnType<typeof reply>>) {
		try {
			return await work();
		} catch (error) {
			if (error instanceof ToolError) return failure(error.message);
			console.error("Company tool failed:", (error as { code?: string }).code ?? (error as Error).name);
			return failure("That did not work. Wait a moment and try again.");
		}
	}
	// The role comes from the database for this very request. No argument can change it.
	const adminsOnly = (what: string) =>
		failure(`403 Forbidden: only admins of your company can ${what}, and your role is member. Ask a company admin.`);

	server.registerTool(
		"list_my_companies",
		{
			title: "List my companies",
			description:
				"List the companies the signed-in person belongs to, their role in each, and which one this connection acts for. No tool can switch company: to work in another one, the user disconnects and connects again and picks it. It changes nothing.",
			inputSchema: listMyCompaniesInput,
			outputSchema: listMyCompaniesOutput,
			annotations: readsOnly,
		},
		async () =>
			guarded(async () => {
				const result = await listMyCompanies(env.DB, tenant.userId, tenant.orgId);
				const lines = result.companies.map((c) => `- ${c.name} (${c.role})${c.current ? " <- this connection" : ""}`);
				return reply(result, `${lines.join("\n")}\nTo work in another company, disconnect and connect again.`);
			}),
	);

	server.registerTool(
		"get_company_settings",
		{
			title: "Get company settings",
			description:
				"Read your company's currency, the month its fiscal year starts and its sales threshold. It changes nothing.",
			inputSchema: getSettingsInput,
			outputSchema: settingsOutput,
			annotations: readsOnly,
		},
		async () =>
			guarded(async () => {
				const result = await readSettings(env.SETTINGS_CACHE, tenant);
				return reply(
					result,
					`Currency ${result.currency}, fiscal year starts in month ${result.fiscal_year_start_month}, sales threshold ${result.sales_threshold}.`,
				);
			}),
	);

	server.registerTool(
		"update_company_settings",
		{
			title: "Update company settings",
			description:
				"Change your company's currency, fiscal year start month or sales threshold. Send only what changes. Admins only.",
			inputSchema: updateSettingsInput,
			outputSchema: settingsOutput,
			annotations: writes,
		},
		async (args) => {
			if (tenant.role !== "admin") return adminsOnly("change its settings");
			if (Object.values(args).every((value) => value === undefined)) return failure("Say which setting to change.");
			return guarded(async () => reply(await updateSettings(env.SETTINGS_CACHE, tenant, args), "Settings saved."));
		},
	);

	server.registerTool(
		"invite_member",
		{
			title: "Invite a member",
			description:
				"Invite a person to your company by e-mail address, as member or admin. No e-mail is sent: give the admin the returned page address to pass on. Admins only.",
			inputSchema: inviteMemberInput,
			outputSchema: inviteMemberOutput,
			annotations: { ...writes, idempotentHint: false },
		},
		async (args) => {
			if (tenant.role !== "admin") return adminsOnly("invite people");
			return guarded(async () => {
				const deps = { db: env.DB, adapter: (await auth.$context).adapter };
				const result = await inviteMember(deps, tenant, args, `${env.BETTER_AUTH_URL}/invitations`);
				return reply(result, `Invited ${result.email} as ${result.role}. No e-mail is sent: ask them to sign in at ${result.accept_at}.`);
			});
		},
	);

	server.registerTool(
		"remove_member",
		{
			title: "Remove a member",
			description:
				"Remove a person from your company by e-mail address. They lose access on their next call. Confirm with the user first. Admins only; you cannot remove yourself.",
			inputSchema: removeMemberInput,
			outputSchema: removeMemberOutput,
			annotations: { ...writes, destructiveHint: true },
		},
		async (args) => {
			if (tenant.role !== "admin") return adminsOnly("remove people");
			return guarded(async () => {
				const deps = { db: env.DB, adapter: (await auth.$context).adapter };
				const result = await removeMember(deps, tenant, args);
				return reply(result, `Removed ${result.email}.`);
			});
		},
	);

	return server;
}
