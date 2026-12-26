import { bindings, defineConfig } from "cf/config";

export default defineConfig({
	worker: {
		name: "shopping-list",
		compatibilityDate: "2026-12-24",
		compatibilityFlags: [
			"nodejs_compat",
		],
		env: {
			ASSETS: bindings.assets(),
			DB: bindings.d1({ name: "shopping-list" }),
			ADMIN_SETUP_TOKEN: bindings.secret(),
		},
	},
});
