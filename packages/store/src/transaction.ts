import type { DatabaseSync } from "node:sqlite";

export function inTransaction<Result>(db: DatabaseSync, work: () => Result): Result {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    rollBackIfOpen(db);
    throw error;
  }
}

function rollBackIfOpen(db: DatabaseSync): void {
  try {
    db.exec("ROLLBACK");
  } catch {
    return;
  }
}
