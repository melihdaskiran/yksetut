import assert from 'node:assert/strict';

// Exercise each drift independently, restoring the migrated schema before the next case.
export async function assertReleaseCheck(db, query, column, changes) {
  async function matches(expected, context) {
    const { rows } = await db.query(query);
    assert.deepEqual(rows, [{ [column]: expected }], context);
  }

  await matches(true, column);
  for (const sql of changes) {
    await db.exec('begin');
    try {
      await db.exec(sql);
      await matches(false, sql);
    } finally {
      await db.exec('rollback');
    }
  }
  await matches(true, column);
}
