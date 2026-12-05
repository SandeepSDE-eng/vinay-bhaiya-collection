# Vinay Bhaiya Collection on Render

The accounts are `sandeep` (owner) and `vinay` (collection entry).

## Deploy the free Blueprint

1. In Render, dismiss the previous paid Blueprint prompt. Open **New → Blueprint**, connect this repo, and select `main` and `render.yaml`.
2. Review the plan. It provisions a Free web service and Free Postgres. Render connects the database through `DATABASE_URL`; the app creates its tables on startup.
3. Set distinct passwords of 16–128 characters in Render's `OWNER_PASSWORD` and `VINAY_PASSWORD` fields. Deploy, then use the HTTPS link shown by Render.
4. Verify both logins. To migrate an existing ledger, export its JSON backup, then import it as `sandeep` from **Backup**. Check the closing balances before switching to the new URL.

The free web service can sleep after 15 minutes without traffic. The Render Free Postgres database expires 30 days after creation. Export the ledger as JSON before then and keep the export outside GitHub. Restore it if you move the database. The same app also accepts an existing PostgreSQL connection through `DATABASE_URL` if you decide to switch providers or plans.

Local use defaults to SQLite in `./data`. Set both passwords in the local environment, then run `npm install` and `npm start` with Node 24. The local URL is `http://localhost:3000`.
