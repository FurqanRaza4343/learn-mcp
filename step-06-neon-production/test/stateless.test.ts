import { beforeEach, expect, it } from "vite-plus/test";
import { ALICE, CAROL, callTool, seedDatabase } from "./helpers.ts";

beforeEach(seedDatabase);

// One isolate serves many requests at once, so anything created at module level is shared between
// them. Calls from two companies are fired together: every reply must hold only its own data.
it("answers concurrent calls from two companies without mixing them up", async () => {
	const people = Array.from({ length: 10 }, (_, i) => (i % 2 === 0 ? ALICE : CAROL));
	const replies = await Promise.all(
		people.map((person, i) => callTool(i + 1, "answer_business_question", { question: "best_customers" }, person)),
	);
	replies.forEach((reply, i) => {
		expect(reply.body.id).toBe(i + 1);
		expect(reply.body.result?.isError).toBeUndefined();
		const text = JSON.stringify(reply.body.result);
		expect(text.includes("Only Lahore Customer")).toBe(people[i] === CAROL);
	});
});
