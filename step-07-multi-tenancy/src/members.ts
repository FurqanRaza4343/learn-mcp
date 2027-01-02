import type { Auth } from "./auth-core.ts";
import { z } from "zod";
import { ROLES } from "./auth-core.ts";
import type { Caller } from "./identity.ts";
import { ToolError } from "./orders.ts";

// The tool that shows who belongs to a company. Companies and members live in the D1 auth
// database, so this file is the only place besides identity.ts that reads it.

export const listCompanyMembersInput = z.object({});

export const listCompanyMembersOutput = z.object({
	company: z.string().describe("The name of your company."),
	members: z
		.array(
			z.object({
				name: z.string().describe("The member's name."),
				email: z.string().describe("The member's e-mail address."),
				role: z.string().describe("Either 'admin' or 'member'."),
			}),
		)
		.describe("Everyone in the company, admins first."),
});

// Only reads, and only for the company the caller's token names (checked in identity.ts).
export async function listCompanyMembers(
	db: D1Database,
	orgId: string,
): Promise<z.infer<typeof listCompanyMembersOutput>> {
	const company = await db
		.prepare('SELECT "name" FROM "organization" WHERE "id" = ?1')
		.bind(orgId)
		.first<{ name: string }>();

	const { results } = await db
		.prepare(
			`SELECT u."name" AS name, u."email" AS email, m."role" AS role
			 FROM "member" m JOIN "user" u ON u."id" = m."userId"
			 WHERE m."organizationId" = ?1
			 ORDER BY CASE m."role" WHEN 'admin' THEN 0 WHEN 'owner' THEN 0 ELSE 1 END, m."createdAt", m."id"
			 LIMIT 200`,
		)
		.bind(orgId)
		.all<{ name: string; email: string; role: string }>();

	return { company: company?.name ?? "Your company", members: results };
}

// ---- a company's life --------------------------------------------------------------------------
// The organization plugin's endpoints expect a browser session, not the connector's token, so these
// write through Better Auth's database adapter. The caller's admin role is checked by the tool.

export const listMyCompaniesInput = z.object({});
export const listMyCompaniesOutput = z.object({
	companies: z.array(z.object({ name: z.string(), role: z.string(), current: z.boolean() })),
});

export async function listMyCompanies(
	db: D1Database,
	userId: string,
	currentOrgId: string,
): Promise<z.infer<typeof listMyCompaniesOutput>> {
	const { results } = await db
		.prepare(
			`SELECT o."id" AS id, o."name" AS name, m."role" AS role
			 FROM "member" m JOIN "organization" o ON o."id" = m."organizationId"
			 WHERE m."userId" = ?1 ORDER BY o."name" LIMIT 50`,
		)
		.bind(userId)
		.all<{ id: string; name: string; role: string }>();
	return { companies: results.map(({ id, name, role }) => ({ name, role, current: id === currentOrgId })) };
}

const email = z.email().max(254).describe("The person's e-mail address.");
export const inviteMemberInput = z.object({ email, role: z.enum(ROLES).default("member") });
export const inviteMemberOutput = z.object({ email: z.string(), role: z.string(), accept_at: z.string(), expires_at: z.string() });
export const removeMemberInput = z.object({ email });
export const removeMemberOutput = z.object({ email: z.string(), removed: z.boolean() });

async function findMember(db: D1Database, orgId: string, address: string) {
	return db
		.prepare(
			`SELECT m."id" AS id, m."userId" AS userId FROM "member" m JOIN "user" u ON u."id" = m."userId"
			 WHERE m."organizationId" = ?1 AND lower(u."email") = ?2`,
		)
		.bind(orgId, address)
		.first<{ id: string; userId: string }>();
}

type Deps = { db: D1Database; adapter: Awaited<Auth["$context"]>["adapter"] };

export async function inviteMember(
	{ db, adapter }: Deps,
	tenant: Caller,
	input: z.infer<typeof inviteMemberInput>,
	acceptAt: string,
): Promise<z.infer<typeof inviteMemberOutput>> {
	const address = input.email.toLowerCase();
	if (await findMember(db, tenant.orgId, address)) throw new ToolError(`${address} is already a member of your company.`);
	const where = [
		{ field: "organizationId", value: tenant.orgId },
		{ field: "email", value: address },
		{ field: "status", value: "pending" },
	];
	// Inviting the same address again replaces the earlier invitation.
	await adapter.deleteMany({ model: "invitation", where });
	const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000);
	await adapter.create({
		model: "invitation",
		data: {
			organizationId: tenant.orgId,
			email: address,
			role: input.role,
			status: "pending",
			expiresAt,
			createdAt: new Date(),
			inviterId: tenant.userId,
		},
	});
	return { email: address, role: input.role, accept_at: acceptAt, expires_at: expiresAt.toISOString() };
}

export async function removeMember(
	{ db, adapter }: Deps,
	tenant: Caller,
	input: z.infer<typeof removeMemberInput>,
): Promise<z.infer<typeof removeMemberOutput>> {
	const address = input.email.toLowerCase();
	const member = await findMember(db, tenant.orgId, address);
	if (!member) throw new ToolError(`${address} is not a member of your company.`);
	if (member.userId === tenant.userId) throw new ToolError("You cannot remove yourself. Ask another admin.");
	await adapter.delete({
		model: "member",
		where: [
			{ field: "id", value: member.id },
			{ field: "organizationId", value: tenant.orgId },
		],
	});
	// An invitation still waiting would let them straight back in.
	await adapter.deleteMany({
		model: "invitation",
		where: [
			{ field: "organizationId", value: tenant.orgId },
			{ field: "email", value: address },
		],
	});
	return { email: address, removed: true };
}
