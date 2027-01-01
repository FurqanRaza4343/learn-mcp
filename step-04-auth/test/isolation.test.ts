import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vite-plus/test";
import { ALICE, BOB, CAROL, callTool, clearNotes, mcpRequest, readResource, seedDatabase, tokenFor } from "./helpers.ts";

// The most important tests of this step: a person sees their own notes and nobody else's, and
// what a person may do depends on the role the database holds today.

beforeEach(async () => {
	await seedDatabase();
	await clearNotes();
});

let counter = 0;
const next = () => ++counter;

type Saved = { id: string; customer: string };
type Listed = { notes: Array<{ id: string; customer: string }>; nextCursor?: string };

async function saveAs(person: typeof ALICE, customer: string, text = "private text"): Promise<Saved> {
	const { body } = await callTool(next(), "create_note", { customer, text }, person);
	expect(body.result?.isError).toBeUndefined();
	return body.result?.structuredContent as Saved;
}

describe("one user cannot reach another user's notes", () => {
	// Bob is in the SAME company as Alice, so this is the hardest case: same company, other person.
	it("hides Alice's note from Bob, who is in her company: list, read, resource and delete", async () => {
		const secret = await saveAs(ALICE, "Alice's customer", "Alice's secret price list");

		const bobsList = await callTool(next(), "list_notes", {}, BOB);
		expect(bobsList.body.result?.structuredContent).toEqual({ notes: [] });
		expect(JSON.stringify(bobsList.body.result)).not.toContain("Alice's");

		const bobsGet = await callTool(next(), "get_note", { id: secret.id }, BOB);
		expect(bobsGet.body.result?.isError).toBe(true);
		expect(JSON.stringify(bobsGet.body.result)).not.toContain("secret price list");

		const bobsResources = await mcpRequest(next(), "resources/list", {}, BOB);
		expect(bobsResources.body.result?.resources).toEqual([]);

		const bobsRead = await readResource(next(), `note://${secret.id}`, BOB);
		expect(bobsRead.body.result).toBeUndefined();
		expect(JSON.stringify(bobsRead.body)).not.toContain("secret price list");

		const bobsDelete = await callTool(next(), "delete_note", { id: secret.id }, BOB);
		expect(bobsDelete.body.result?.isError).toBe(true);

		// Alice's note is still there, untouched.
		const alicesGet = await callTool(next(), "get_note", { id: secret.id }, ALICE);
		expect(alicesGet.body.result?.isError).toBeUndefined();
		expect(JSON.stringify(alicesGet.body.result)).toContain("Alice's secret price list");
	});

	it("hides Alice's note from Carol, who is in another company", async () => {
		const secret = await saveAs(ALICE, "Alice's customer", "Alice's secret price list");
		const get = await callTool(next(), "get_note", { id: secret.id }, CAROL);
		expect(get.body.result?.isError).toBe(true);
		const list = await callTool(next(), "list_notes", {}, CAROL);
		expect(list.body.result?.structuredContent).toEqual({ notes: [] });
		const read = await readResource(next(), `note://${secret.id}`, CAROL);
		expect(read.body.result).toBeUndefined();
	});

	it("lets each person see exactly their own notes, even when they have many", async () => {
		await saveAs(ALICE, "A1");
		await saveAs(ALICE, "A2");
		await saveAs(BOB, "B1");
		await saveAs(CAROL, "C1");

		const names = async (person: typeof ALICE) => {
			const { body } = await callTool(next(), "list_notes", {}, person);
			return (body.result?.structuredContent as Listed).notes.map((note) => note.customer).sort();
		};
		expect(await names(ALICE)).toEqual(["A1", "A2"]);
		expect(await names(BOB)).toEqual(["B1"]);
		expect(await names(CAROL)).toEqual(["C1"]);
	});

	it("keeps a page cursor from leading into someone else's notes", async () => {
		await saveAs(ALICE, "A1");
		await saveAs(ALICE, "A2");
		await saveAs(BOB, "B1");
		await saveAs(BOB, "B2");

		const alicesFirstPage = await callTool(next(), "list_notes", { limit: 1 }, ALICE);
		const cursor = (alicesFirstPage.body.result?.structuredContent as Listed).nextCursor;
		expect(cursor).toBeTruthy();

		// Bob tries Alice's cursor. Whatever he gets, it can only come from his own prefix.
		const bobsTry = await callTool(next(), "list_notes", { limit: 50, cursor }, BOB);
		const seen = JSON.stringify(bobsTry.body.result);
		expect(seen).not.toContain("A1");
		expect(seen).not.toContain("A2");
	});

	it("never takes a company, user or role from tool input: no tool has such a parameter", async () => {
		const { body } = await mcpRequest(next(), "tools/list");
		const forbidden = /^(org|orgid|org_id|organization|organizationid|company|tenant|user|userid|user_id|role|owner)$/i;
		for (const tool of body.result?.tools ?? []) {
			for (const name of Object.keys(tool.inputSchema?.properties ?? {})) {
				expect(name, `${tool.name}.${name}`).not.toMatch(forbidden);
			}
		}
	});

	it("ignores a company or user the model sneaks into a tool call", async () => {
		const { body } = await callTool(
			next(),
			"create_note",
			{ customer: "Sneaky", text: "filed under someone else?", orgId: "org_b", userId: CAROL.userId },
			ALICE,
		);
		// Either the extra fields are refused or they are ignored. What must never happen is that
		// the note lands in Carol's company.
		if (!body.result?.isError) {
			const inCarolsCompany = await env.NOTES.list({ prefix: "org:org_b:" });
			expect(inCarolsCompany.keys).toEqual([]);
		}
		const carolsList = await callTool(next(), "list_notes", {}, CAROL);
		expect(carolsList.body.result?.structuredContent).toEqual({ notes: [] });
	});

	it("files every note under its own company and user in KV", async () => {
		await saveAs(ALICE, "A1");
		await saveAs(BOB, "B1");
		await saveAs(CAROL, "C1");
		const { keys } = await env.NOTES.list({ prefix: "org:" });
		const names = keys.map((key) => key.name).map((name) => name.replace(/:note:.*$/, ""));
		expect(names.sort()).toEqual(["org:org_a:user:u_alice", "org:org_a:user:u_bob", "org:org_b:user:u_carol"]);
	});
});

describe("the admin-only tool", () => {
	const members = async (person: typeof ALICE) => callTool(next(), "list_company_members", {}, person);

	it("shows an admin the people of their own company, and only that company", async () => {
		const { body } = await members(ALICE);
		expect(body.result?.isError).toBeUndefined();
		const result = body.result?.structuredContent as { company: string; members: Array<{ name: string; role: string }> };
		expect(result.company).toBe("Karachi Foods");
		expect(result.members.map((m) => `${m.name}:${m.role}`)).toEqual(["Alice Admin:admin", "Bob Member:member"]);
		expect(JSON.stringify(body.result)).not.toContain("Carol");
	});

	it("gives a plain member a 403 error that says what to do, and no data", async () => {
		const { status, body } = await members(BOB);
		expect(status).toBe(200); // the tool answers; the error is in the result
		expect(body.result?.isError).toBe(true);
		const text = body.result?.content?.[0]?.text ?? "";
		expect(text).toContain("403");
		expect(text).toContain("admin");
		expect(body.result?.structuredContent).toBeUndefined();
		expect(text).not.toContain("alice@a.example");
	});

	it("shows another company's admin only their own people", async () => {
		const { body } = await members(CAROL);
		const result = body.result?.structuredContent as { company: string; members: Array<{ name: string }> };
		expect(result.company).toBe("Lahore Mart");
		expect(result.members.map((m) => m.name)).toEqual(["Carol Admin"]);
	});
});

describe("the role is read from the database on every request", () => {
	it("stops an admin the moment they are demoted, with the same token", async () => {
		const token = await tokenFor(ALICE);
		const before = await callTool(next(), "list_company_members", {}, token);
		expect(before.body.result?.isError).toBeUndefined();

		await env.DB.prepare('UPDATE "member" SET "role" = \'member\' WHERE "userId" = ?1').bind(ALICE.userId).run();

		const after = await callTool(next(), "list_company_members", {}, token);
		expect(after.body.result?.isError).toBe(true);
		expect(after.body.result?.content?.[0]?.text).toContain("403");
	});

	it("gives a member the admin tool the moment they are promoted", async () => {
		const token = await tokenFor(BOB);
		expect((await callTool(next(), "list_company_members", {}, token)).body.result?.isError).toBe(true);
		await env.DB.prepare('UPDATE "member" SET "role" = \'admin\' WHERE "userId" = ?1').bind(BOB.userId).run();
		expect((await callTool(next(), "list_company_members", {}, token)).body.result?.isError).toBeUndefined();
	});

	it("shuts a removed member out of everything, notes included, with the same token", async () => {
		const token = await tokenFor(BOB);
		await saveAs(BOB, "B1");
		expect((await callTool(next(), "list_notes", {}, token)).status).toBe(200);

		await env.DB.prepare('DELETE FROM "member" WHERE "userId" = ?1').bind(BOB.userId).run();

		const after = await callTool(next(), "list_notes", {}, token);
		expect(after.status).toBe(403);
		expect(JSON.stringify(after.body)).not.toContain("B1");
	});

	it("does not allow two membership rows for one person in one company", async () => {
		const duplicate = env.DB
			.prepare('INSERT INTO "member" ("id","organizationId","userId","role","createdAt") VALUES (\'m_dup\',\'org_a\',\'u_bob\',\'admin\',1)')
			.run();
		await expect(duplicate).rejects.toThrow();
	});
});
