// Runs `cf hyperdrive create` with hyperdrive.json as the request body. It exists because Windows
// PowerShell strips the quotes from a JSON argument. It never prints the file, which holds a password.
//   node scripts/hyperdrive.ts [file] [--dry-run]
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
const file = args.find((arg) => !arg.startsWith("--")) ?? "hyperdrive.json";

let body: string;
try {
	const request = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, "")) as { origin: { password: string } };
	// The password is taken from the file scripts/connector.ts wrote, so nobody has to copy it.
	const url = /^PROD_URL=(.+)$/m.exec(readFileSync(".env.hyperdrive", "utf8"))?.[1]?.trim();
	if (!url) throw new Error("no PROD_URL");
	request.origin.password = decodeURIComponent(new URL(url).password);
	body = JSON.stringify(request);
} catch {
	// A parser's own message can quote the text, so it is not shown.
	console.error(`${file} or .env.hyperdrive is missing or cannot be read.`);
	process.exit(1);
}

const result = spawnSync(
	process.execPath,
	["node_modules/cf/bin/cf", "hyperdrive", "create", "--body", body, ...args.filter((arg) => arg.startsWith("--"))],
	{ stdio: "inherit" },
);
process.exit(result.status ?? 1);
