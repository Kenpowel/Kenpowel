import { seed } from "../core/seed.js";
import { config } from "./config.js";
import { SqliteStore } from "./sqlite-store.js";

const store = new SqliteStore(config.dbPath);
store.migrate();
console.log(seed(store) ? "Seeded demo workspace, brand, accounts and users" : "Seed data already present");
store.close();
