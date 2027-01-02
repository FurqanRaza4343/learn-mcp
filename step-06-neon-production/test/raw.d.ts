// Vite can import a file's text with ?raw. The tests use it to read the migration SQL files.
declare module "*.sql?raw" {
	const sql: string;
	export default sql;
}
