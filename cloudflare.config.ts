import { bindings, defineConfig } from "cf/config";

export default defineConfig({
	worker: {
		name: "shopping-list",
		compatibilityDate: "2026-12-24",
		limits: {
			cpuMs: 1000,
		},
		compatibilityFlags: [
			"nodejs_compat",
		],
		env: {
			ASSETS: bindings.assets(),
			DB: bindings.d1({ name: "shopping-list-db" }),
			PASSWORD_PEPPER: bindings.secret(),
			ADMIN_INITIAL_PASSWORD: bindings.secret(),
		},
	},
});
