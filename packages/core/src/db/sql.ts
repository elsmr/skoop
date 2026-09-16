// Ambient: Bun bundles .sql files as text when imported with { type: "text" }.
declare module "*.sql" {
  const sql: string;
  export default sql;
}
