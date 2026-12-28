import { bindings, defineConfig, exports } from "cf/config";

export default defineConfig({
	worker: {
		name: "shopping-list",
		entrypoint: "./src/worker.ts",
		compatibilityDate: "2026-12-24",
		limits: {
			cpuMs: 1000,
		},
		compatibilityFlags: [
			"nodejs_compat",
		],
		env: {
			ASSETS: bindings.assets(),
			DB: bindings.d1({ name: "shopping-list", id: process.env.CLOUDFLARE_D1_DATABASE_ID }),
			ADMIN_SETUP_TOKEN: bindings.secret(),
			PASSWORD_PEPPER: bindings.secret(),
		},
		exports: {
			ListObject: exports.durableObject({ storage: "sqlite" }),
		},
	},
});
