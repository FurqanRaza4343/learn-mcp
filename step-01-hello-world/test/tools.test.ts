import { expect, it } from "vite-plus/test";
import { callTool, mcpRequest } from "./helpers.ts";

it("lists exactly the two tools", async () => {
	const { status, body } = await mcpRequest(1, "tools/list");
	expect(status).toBe(200);
	const names = body.result?.tools?.map((tool) => tool.name).sort();
	expect(names).toEqual(["get_time", "greet"]);
});

it("greet returns text and structured content", async () => {
	const { body } = await callTool(2, "greet", { name: "Ayesha" });
	expect(body.result?.structuredContent).toEqual({
		greeting: "Hello, Ayesha! Welcome to Stockroom.",
	});
});

it("greet refuses a missing name instead of guessing", async () => {
	const { body } = await callTool(3, "greet", {});
	expect(body.result?.isError).toBe(true);
	expect(body.result?.content?.[0]?.text).toContain("name");
});

it("get_time defaults to UTC", async () => {
	const { body } = await callTool(4, "get_time", {});
	expect(body.result?.isError).toBeUndefined();
	expect(body.result?.structuredContent?.timezone).toBe("UTC");
	expect(String(body.result?.structuredContent?.iso)).toMatch(/^\d{4}-\d{2}-\d{2}T/);
});

it("get_time works for a named IANA zone", async () => {
	const { body } = await callTool(5, "get_time", { timezone: "Asia/Karachi" });
	expect(body.result?.structuredContent?.timezone).toBe("Asia/Karachi");
});

it("get_time gives a recoverable error for an unknown zone", async () => {
	const { body } = await callTool(6, "get_time", { timezone: "Mars/Olympus" });
	expect(body.result?.isError).toBe(true);
	// The message tells the model how to fix the call.
	expect(body.result?.content?.[0]?.text).toContain("Asia/Karachi");
});
