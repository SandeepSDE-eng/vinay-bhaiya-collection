CREATE TABLE ledger (id INTEGER PRIMARY KEY CHECK (id = 1), revision INTEGER NOT NULL DEFAULT 0, token TEXT);
--> statement-breakpoint
INSERT INTO ledger (id) VALUES (1);
--> statement-breakpoint
CREATE TABLE records (kind TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (kind,id));
