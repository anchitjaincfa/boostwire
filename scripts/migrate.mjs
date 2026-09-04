/**
 * Migration runner. Applies db/migrations/*.sql in filename order, exactly once each.
 *
 * Runs on a CI runner (or Vercel), never on a developer machine — this project is built with no
 * local clone and no local node_modules.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import postgres from 'postgres';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set');
  process.exit(1);
}

const sql = postgres(url, { prepare: false, max: 1, connect_timeout: 20, idle_timeout: 5 });

const dir = join(process.cwd(), 'db', 'migrations');
const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();

try {
  // The `boostwire` schema and the least-privilege `boostwire_app` role are provisioned out of
  // band by an administrator. This script deliberately runs as a role that CANNOT create schemas
  // or extensions, so a migration can never quietly widen its own blast radius.
  await sql`
    create table if not exists boostwire.schema_migration (
      filename    text primary key,
      sha256      text not null,
      applied_at  timestamptz not null default now()
    )
  `;

  const applied = await sql`select filename, sha256 from boostwire.schema_migration`;
  const seen = new Map(applied.map((r) => [r.filename, r.sha256]));

  let ran = 0;
  for (const file of files) {
    const body = readFileSync(join(dir, file), 'utf8');
    const sha = createHash('sha256').update(body).digest('hex');
    const prior = seen.get(file);

    if (prior) {
      // An edited migration that has already run is a silent divergence between environments.
      if (prior !== sha) {
        console.error(
          `\nMigration ${file} was ALREADY APPLIED but its contents changed.\n` +
            `  applied sha: ${prior}\n  current sha: ${sha}\n` +
            `Write a new migration instead of editing an applied one.`,
        );
        process.exit(1);
      }
      console.log(`skip  ${file}`);
      continue;
    }

    console.log(`apply ${file}`);
    await sql.unsafe(body);
    await sql`insert into boostwire.schema_migration (filename, sha256) values (${file}, ${sha})`;
    ran++;
  }

  console.log(`\n${ran} migration(s) applied, ${files.length - ran} already present.`);
} finally {
  await sql.end({ timeout: 5 });
}
