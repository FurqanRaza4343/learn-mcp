// Gives the connector role a new password on one branch and writes its connection string to a
// git-ignored file. Nothing secret is printed.
//   node --env-file=.env.owner scripts/connector.ts <output file> <variable name>
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Client } from "pg";

export async function connectorUrl(ownerUrl: string): Promise<string> {
	const password = `Aa1-${randomBytes(30).toString("base64url")}`;
	const client = new Client({ connectionString: ownerUrl });
	await client.connect();
	try {
		// The password holds only letters, digits, - and _, so it is safe inside the quotes.
		await client.query(`ALTER ROLE stockroom_app LOGIN PASSWORD '${password}'`);
	} finally {
		await client.end();
	}
	const url = new URL(ownerUrl);
	url.username = "stockroom_app";
	url.password = password;
	// Hyperdrive and the local runtime talk to Neon's direct address, not its pooler.
	url.hostname = url.hostname.replace("-pooler", "");
	return url.toString();
}

if (process.argv[1]?.endsWith("connector.ts")) {
	const [, , file, name] = process.argv;
	if (!file || !name) throw new Error("Usage: connector.ts <output file> <variable name>");
	const line = `${name}=${await connectorUrl(process.env["DATABASE_URL"] ?? "")}`;
	const rest = existsSync(file)
		? readFileSync(file, "utf8").split(/\r?\n/).filter((l) => l !== "" && !l.startsWith(`${name}=`))
		: [];
	writeFileSync(file, `${[...rest, line].join("\n")}\n`);
	console.log(`Wrote ${name} to ${file}.`);
}
