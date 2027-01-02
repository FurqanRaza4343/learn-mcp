import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vite-plus/test";
import { auth } from "../src/auth.ts";
import { seedDatabase } from "./helpers.ts";

beforeEach(seedDatabase);

// A first-time sign-in creates the user and a session. These tests do exactly that, through the
// same internal functions Better Auth calls after GitHub says who the person is, so the
// "personal company" hook runs for real.

async function signUp(name: string, email: string) {
	const context = await auth.$context;
	// The second argument says how the person arrived: through GitHub.
	const user = await context.internalAdapter.createUser(
		{ name, email, emailVerified: true },
		{ method: "oauth", oauth: { providerId: "github", profile: {} } },
	);
	const session = await context.internalAdapter.createSession(user.id);
	return { user, session, context };
}

// The company a session acts for. Better Auth's organization plugin adds this field to the session.
function activeCompany(session: object): unknown {
	return (session as Record<string, unknown>)["activeOrganizationId"];
}

describe("the first sign-in", () => {
	it("gives the new person a company of their own, with them as its admin", async () => {
		const { user, session } = await signUp("Zainab Khan", "zainab@example.com");

		const member = await env.DB.prepare('SELECT "organizationId", "role" FROM "member" WHERE "userId" = ?1')
			.bind(user.id)
			.all<{ organizationId: string; role: string }>();
		expect(member.results).toHaveLength(1);
		expect(member.results[0]?.role).toBe("admin");

		const organization = await env.DB.prepare('SELECT "name" FROM "organization" WHERE "id" = ?1')
			.bind(member.results[0]?.organizationId)
			.first<{ name: string }>();
		expect(organization?.name).toBe("Zainab Khan company");

		// The session acts for that company, and that is what ends up in the access token.
		expect(activeCompany(session)).toBe(member.results[0]?.organizationId);
	});

	it("does not make a second company at the next sign-in", async () => {
		const { user, context } = await signUp("Zainab Khan", "zainab@example.com");
		const second = await context.internalAdapter.createSession(user.id);

		const rows = await env.DB.prepare('SELECT "organizationId" FROM "member" WHERE "userId" = ?1')
			.bind(user.id)
			.all<{ organizationId: string }>();
		expect(rows.results).toHaveLength(1);
		expect(activeCompany(second)).toBe(rows.results[0]?.organizationId);
	});

	it("gives two new people two separate companies", async () => {
		const one = await signUp("One Person", "one@example.com");
		const two = await signUp("Two Person", "two@example.com");
		expect(activeCompany(one.session)).toBeTruthy();
		expect(activeCompany(two.session)).toBeTruthy();
		expect(activeCompany(one.session)).not.toBe(activeCompany(two.session));
	});

	it("keeps an existing member in the company they already have", async () => {
		const context = await auth.$context;
		const session = await context.internalAdapter.createSession("u_bob");
		expect(activeCompany(session)).toBe("org_a");
	});
});
