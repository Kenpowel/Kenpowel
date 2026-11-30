import { config } from "./config.js";
import { SqliteStore } from "./sqlite-store.js";

const store = new SqliteStore(config.dbPath);
const applied = store.migrate();
console.log(applied.length ? `Applied migrations: ${applied.join(", ")}` : "Database is up to date");
store.close();
