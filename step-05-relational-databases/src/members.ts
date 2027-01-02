import { z } from "zod";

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
