console.error(
  'Refusing to register migrations without executing their SQL. '
    + 'Direct schema_migrations writes can falsely mark unapplied migrations as complete. '
    + 'Use the approved migration runner instead: npm run migrate '
    + '(or npm run migrate:neon-test with its required isolation flags for the isolated test database).',
);
process.exitCode = 1;
