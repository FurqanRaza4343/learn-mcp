// `npm test`: makes a Neon branch that only this run uses, builds the database from the migrations,
// runs the tests against it and deletes the branch. Needs a signed-in Neon CLI (npx neon login).
// A fresh branch of the empty `production` branch also proves the migrations run from nothing.
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { Client } from "pg";
import { connectorUrl } from "./connector.ts";
import { seedCompany } from "./seed.ts";

const { projectId } = JSON.parse(readFileSync(".neon", "utf8")) as { projectId: string };
const branch = `test-${Date.now()}`;
const neon = (args: string) =>
	execSync(`npx -y neon@latest ${args} --project-id ${projectId}`, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });

neon(`branches create --name ${branch} --parent production`);
try {
	const url = neon(`connection-string ${branch}`).trim().split("\n").pop() ?? "";
	const env: NodeJS.ProcessEnv = { ...process.env, DATABASE_URL: url, TEST_OWNER_URL: url };
	execSync("node scripts/migrate.ts", { env, stdio: "inherit" });

	// Company A gets the sample year. Company B gets one customer and one order of its own.
	const client = new Client({ connectionString: url });
	await client.connect();
	try {
		await seedCompany(client, "org_a");
		// The Worker under test connects as the connector role, like the deployed one.
		env["HYPERDRIVE_LOCAL_URL"] = await connectorUrl(url);
		await client.query(`
			INSERT INTO customers VALUES ('org_b', 1, 'Only Lahore Customer', 'only@b.example', 'Lahore');
			INSERT INTO categories VALUES ('org_b', 1, 'Lahore Goods');
			INSERT INTO products VALUES ('org_b', 1, 1, 'Lahore Lamp', 500);
			INSERT INTO orders VALUES ('org_b', 1, 1, '2026-06-15');
			INSERT INTO order_items VALUES ('org_b', 1, 1, 1, 2, 500);
		`);
	} finally {
		await client.end();
	}

	execSync(`npx vp test ${process.argv.slice(2).join(" ")}`, { env, stdio: "inherit" });
} finally {
	neon(`branches delete ${branch}`);
}
