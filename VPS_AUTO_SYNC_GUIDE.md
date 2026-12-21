# Auto-Sync Guide: Google AI Studio → VPS MariaDB

Because your **Google AI Studio app** saves to **Firebase Cloud Firestore** while your **VPS app** saves to **MariaDB (`shiv_erp`)**, they use two separate databases by default.

This guide shows how to automatically sync **data** (and optionally **code updates**) from Google AI Studio to your Ubuntu 26 VPS.

---

## Important Behavior Before Enabling Auto-Sync

- **Direction:** The sync runs **one-way (`Firebase Cloud → MariaDB`)**.
- **Safe & Non-Destructive:** It only reads from Firebase (`getDoc`/`getDocs`) and upserts (`INSERT ... ON DUPLICATE KEY UPDATE`) into MariaDB.
- **Conflict Rule:**
  - Records you create in Google AI Studio are automatically copied into MariaDB on every sync run.
  - Avoid editing the **exact same record** in both Google AI Studio and the VPS simultaneously, because the next sync from Firebase overwrites matching record IDs in MariaDB.
  - Deletions made in Firebase are not automatically deleted in MariaDB.

---

## Part 1: Enable Non-Interactive Credentials in `.env` (VPS)

So the migration script can run automatically in the background without prompting for a password:

1. Open `/var/www/shiv-erp/.env`:
   ```bash
   nano /var/www/shiv-erp/.env
   ```

2. Add your Firebase ERP login credentials at the bottom:
   ```env
   FIREBASE_EMAIL=hello@shiventerprise.org
   FIREBASE_PASSWORD=YOUR_FIREBASE_ERP_PASSWORD
   ```
   *(Save with `Ctrl + O`, `Enter`, `Ctrl + X`.)*

3. Lock file permissions so only `root` / your app user can read `.env`:
   ```bash
   chmod 600 /var/www/shiv-erp/.env
   ```

4. Test running the migration once without typing anything:
   ```bash
   cd /var/www/shiv-erp && npm run migrate:mariadb
   ```
   It should complete automatically without asking for email or password.

---

## Part 2: Schedule Automatic Database Sync (Every 6 Hours — Quota-Safe)

> **Important Firestore Read Quota Note:** Running the sync every 5 minutes (288 times/day) re-reads every collection and can exhaust the **50,000 free daily Firestore read units**. Use **`6h`** (4 times/day) or run manually when needed. The sync script automatically skips binary document files already stored in MariaDB (pass `--full` to force re-downloading files, or `--skip-files` for data only).

Use a **systemd timer** (recommended on Ubuntu 26) so it runs reliably in the background and logs cleanly.

1. Find your exact `npm` path:
   ```bash
   which npm
   ```
   *(Usually `/usr/bin/npm` or `/usr/local/bin/npm`.)*

2. Create the sync service file:
   ```bash
   nano /etc/systemd/system/shiv-erp-sync.service
   ```
   Paste *(replace `/usr/bin/npm` if `which npm` printed a different path)*:
   ```ini
   [Unit]
   Description=Sync Shiv Enterprise ERP from Firebase Cloud to MariaDB
   After=network-online.target mariadb.service
   Wants=network-online.target

   [Service]
   Type=oneshot
   WorkingDirectory=/var/www/shiv-erp
   ExecStart=/usr/bin/npm run migrate:mariadb
   ```

3. Create the timer file to run every **6 hours**:
   ```bash
   nano /etc/systemd/system/shiv-erp-sync.timer
   ```
   Paste:
   ```ini
   [Unit]
   Description=Run Shiv Enterprise ERP Firebase -> MariaDB sync every 6 hours

   [Timer]
   OnBootSec=2min
   OnUnitActiveSec=6h
   Persistent=true

   [Install]
   WantedBy=timers.target
   ```

4. Enable and start the timer:
   ```bash
   systemctl daemon-reload
   systemctl enable --now shiv-erp-sync.timer
   ```

5. Verify it is scheduled and check logs anytime:
   ```bash
   systemctl list-timers shiv-erp-sync.timer
   journalctl -u shiv-erp-sync.service -n 30 --no-pager
   ```

Now, whenever you add or edit records in **Google AI Studio**, your VPS MariaDB database will automatically sync every 6 hours — or run `cd /var/www/shiv-erp && npm run migrate:mariadb` anytime for an instant sync. To pause auto-sync completely: `systemctl disable --now shiv-erp-sync.timer`.

---

## Part 3: Syncing Code/Feature Updates from AI Studio (via GitHub)

Database sync copies **data**; when you ask AI Studio to change **UI/features**, push to GitHub from AI Studio and run this on your VPS:

```bash
cd /var/www/shiv-erp && git pull && npm install --legacy-peer-deps && npm run build && pm2 restart shiv-erp
```

---

## Alternative: Real-Time Instant Sync (Single Shared Database)

If you want **0-second real-time sync** between AI Studio and your VPS without waiting 5 minutes, you can configure your VPS `.env` with `VITE_DB_BACKEND=firebase` and rebuild (`npm run build && pm2 restart shiv-erp`). Both sites will then read and write directly to the same Firebase Cloud database (though data stays in Firebase rather than MariaDB).
