// Minimal local type declarations for better-sqlite3 (the package ships no types,
// and @types/better-sqlite3 is outside the allowed dependency list). Covers only what this repo uses.
declare module 'better-sqlite3' {
  type BindValue = number | string | bigint | Buffer | null;
  type BindParams = BindValue[] | [Record<string, BindValue>];

  interface RunResult {
    changes: number;
    lastInsertRowid: number | bigint;
  }

  interface Statement {
    run(...params: BindParams): RunResult;
    get(...params: BindParams): unknown;
    all(...params: BindParams): unknown[];
  }

  interface Options {
    readonly?: boolean;
    fileMustExist?: boolean;
  }

  interface DatabaseInstance {
    prepare(sql: string): Statement;
    exec(sql: string): this;
    pragma(source: string, options?: { simple?: boolean }): unknown;
    transaction<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R;
    close(): this;
    readonly open: boolean;
  }

  interface DatabaseConstructor {
    new (filename: string, options?: Options): DatabaseInstance;
  }

  const Database: DatabaseConstructor;
  namespace Database {
    export type Database = DatabaseInstance;
  }
  export default Database;
}
