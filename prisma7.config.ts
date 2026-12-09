import "dotenv/config";
import { defineConfig } from "prisma/config";

// The App Service settings stay DB_USER, DB_PASSWORD, DB_SERVER, and DB_NAME.
// Prisma's CLI wants a single SQL Server URL, built from those same variables.
function databaseUrl(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const server = process.env.DB_SERVER ?? "localhost";
  const database = process.env.DB_NAME ?? "rally";
  const user = process.env.DB_USER ?? "user";
  const password = process.env.DB_PASSWORD ?? "password";
  return `sqlserver://${server}:1433;database=${database};user=${user};password=${password};encrypt=true;trustServerCertificate=false`;
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    url: databaseUrl(),
  },
});
