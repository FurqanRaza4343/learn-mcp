import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vite-plus/test";
import { ALICE, BOB, CAROL, callTool, seedDatabase, tokenFor } from "./helpers.ts";

// The most important tests of this step: what a person may do depends on the role the database holds today.

beforeEach(async () => {
	await seedDatabase();
});

let counter = 0;
const next = () => ++counter;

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

	it("shuts a removed member out of everything, sales included, with the same token", async () => {
		const token = await tokenFor(BOB);
		expect((await callTool(next(), "answer_business_question", { question: "best_customers" }, token)).status).toBe(200);

		await env.DB.prepare('DELETE FROM "member" WHERE "userId" = ?1').bind(BOB.userId).run();

		const after = await callTool(next(), "answer_business_question", { question: "best_customers" }, token);
		expect(after.status).toBe(403);
		expect(JSON.stringify(after.body)).not.toContain("revenue");
	});

	it("does not allow two membership rows for one person in one company", async () => {
		const duplicate = env.DB
			.prepare('INSERT INTO "member" ("id","organizationId","userId","role","createdAt") VALUES (\'m_dup\',\'org_a\',\'u_bob\',\'admin\',1)')
			.run();
		await expect(duplicate).rejects.toThrow();
	});
});
