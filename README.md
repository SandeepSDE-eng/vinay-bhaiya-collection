# Vinay Bhaiya Collection on Render

This standalone edition uses Node 24 and SQLite on a Render persistent disk. The two existing login names are `sandeep` (owner) and `vinay` (collections). There is no registration page.

1. Put the contents of this folder in a private Git repository. Connect the repository to a Render Blueprint using the included `render.yaml`.
2. Set distinct 16–128 character passwords for `OWNER_PASSWORD` and `VINAY_PASSWORD` in Render's secret environment fields. Give Vinay his password privately. The Blueprint provisions a paid Starter service and 1 GB persistent disk mounted at `/var/data`. Review the shown charges before provisioning.
3. Open the service's HTTPS URL and sign in with both test accounts. To add a domain you own, open the service's custom domain settings, add the domain, and apply the DNS records Render shows.
4. On the existing private Site, sign in as owner and download the JSON backup from Backup. Import it as `sandeep` in the Render app. Verify loan count, active payment count, closing balances, and cancelled payments. Stop entering records in the old app once the final backup is taken and checked, so later entries do not get split between apps.
5. Keep periodic JSON exports in a private location. The app listens on Render's `PORT` and uses `/health` as its health check.

For a local test, set the two passwords in your terminal environment and run `npm start` with Node 24. The default local URL is `http://localhost:3000`. Use an empty disposable `DATA_DIR` for tests.
