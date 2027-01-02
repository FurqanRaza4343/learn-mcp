import { describe, expect, it } from "vite-plus/test";
import { tenantEnvelope, tenantKey, tenantObjectName } from "../../src/tenant.ts";

const a = { orgId: "org_a", userId: "u_1" };
const b = { orgId: "org_b", userId: "u_1" };

describe("tenant-scoped names", () => {
	it("start with the company, so two companies never share one", () => {
		expect(tenantKey(a, "settings")).toBe("org:org_a:settings");
		expect(tenantKey(b, "settings")).not.toBe(tenantKey(a, "settings"));
		expect(tenantObjectName(a)).toBe("org:org_a:user:u_1");
		expect(tenantObjectName(b)).not.toBe(tenantObjectName(a));
		expect(tenantEnvelope(a, "r1")).toEqual({ orgId: "org_a", userId: "u_1", requestId: "r1" });
	});

	it("refuses a part that could be read as another company's key", () => {
		expect(() => tenantKey(a, "x:org:org_b")).toThrow();
		expect(() => tenantKey({ orgId: "" }, "settings")).toThrow();
	});
});
