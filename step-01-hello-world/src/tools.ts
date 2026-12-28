import { z } from "zod";

// One Zod schema per tool input and output: it gives the TypeScript type, the runtime check
// and the JSON Schema that the model reads, so the three can never disagree.

export const greetInput = z.object({
	name: z
		.string()
		.trim()
		.min(1)
		.max(100)
		.describe("The name of the person to greet, for example 'Ayesha'."),
});

export const greetOutput = z.object({
	greeting: z.string().describe("The greeting to show the user."),
});

export function greet({ name }: z.infer<typeof greetInput>): z.infer<typeof greetOutput> {
	return { greeting: `Hello, ${name}! Welcome to Stockroom.` };
}

export const getTimeInput = z.object({
	timezone: z
		.string()
		.trim()
		.min(1)
		.max(64)
		.optional()
		.describe(
			"IANA time zone name, for example 'Asia/Karachi' or 'Europe/London'. Leave it out for UTC.",
		),
});

export const getTimeOutput = z.object({
	timezone: z.string().describe("The IANA time zone the time is shown in."),
	iso: z.string().describe("The current moment in UTC, in ISO 8601 form."),
	local: z.string().describe("The current date and time in that time zone, ready to read out."),
});

export type GetTimeResult =
	| { ok: true; value: z.infer<typeof getTimeOutput> }
	| { ok: false; message: string };

// `now` is a parameter so a test can pass a fixed moment. The Worker passes nothing,
// so the real clock is used on every call and no time is kept between requests.
export function getTime(timezone = "UTC", now: Date = new Date()): GetTimeResult {
	let formatter: Intl.DateTimeFormat;
	try {
		formatter = new Intl.DateTimeFormat("en-GB", {
			timeZone: timezone,
			dateStyle: "full",
			timeStyle: "long",
		});
	} catch {
		// A wrong time zone is the model's mistake to fix, so say how, instead of throwing.
		return {
			ok: false,
			message: `Unknown time zone "${timezone}". Use an IANA name such as "Asia/Karachi" or "Europe/London", or leave it out for UTC.`,
		};
	}
	return {
		ok: true,
		value: {
			timezone: formatter.resolvedOptions().timeZone,
			iso: now.toISOString(),
			local: formatter.format(now),
		},
	};
}
