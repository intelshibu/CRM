# Auto-Sync Guide: Google AI Studio → VPS MariaDB

Because your **Google AI Studio app** saves to **Firebase Cloud Firestore** while your **VPS app** saves to **MariaDB (`shiv_erp`)**, they use two separate databases by default.

This guide shows how to automatically sync **data** (and optionally **code updates**) from Google AI Studio to your Ubuntu 26 VPS.

---

## Important Behavior Before Enabling Auto-Sync

- **Direction:** The sync runs **one-way (`Firebase Cloud → MariaDB`)**.
- **Exact Mirror & Read-Only on Firebase:** It only reads from Firebase (`getDoc`/`getDocs`), upserts (`INSERT ... ON DUPLICATE KEY UPDATE`) active records, and removes MariaDB rows that were deleted in Firebase so counts and balances match exactly. (Pass `--keep-deleted` if you ever want to retain extra VPS-only rows.)
- **Conflict Rule:**
  - Records you create, edit, or delete in Google AI Studio are mirrored into MariaDB each time you run the manual sync command.
  - Avoid creating/editing records directly in the VPS simultaneously while syncing from Firebase, because syncing from Firebase overwrites matching records and removes records absent from Firebase.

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

## Part 2: Stop Automatic Database Sync & Use Manual Sync

> **Note:** Stopping `shiv-erp-sync.timer` only stops the automatic **Firebase → MariaDB data sync** (preventing background Firestore read quota usage). It does **not** affect `shiv-erp-autodeploy.timer`, which handles code/UI updates from GitHub.

### 1. Stop and disable the automatic sync timer (Ubuntu VPS)

```bash
systemctl stop shiv-erp-sync.timer shiv-erp-sync.service
systemctl disable shiv-erp-sync.timer
systemctl daemon-reload
```

### 2. Optional: Permanently remove the sync timer and service files

```bash
rm -f /etc/systemd/system/shiv-erp-sync.timer /etc/systemd/system/shiv-erp-sync.service
systemctl daemon-reload
systemctl reset-failed
```

### 3. Verify automatic sync is stopped

```bash
systemctl list-timers 'shiv-erp*'
```

*(You should **not** see `shiv-erp-sync.timer` in the list. If you enabled GitHub code auto-deploy, `shiv-erp-autodeploy.timer` will still appear.)*

### 4. Manual sync commands (run anytime from your VPS)

- **Normal sync (recommended — data + only new or changed document files):**
  ```bash
  cd /var/www/shiv-erp && npm run migrate:mariadb
  ```
- **Data only (fastest — fewest Firestore reads, skips document files):**
  ```bash
  cd /var/www/shiv-erp && npm run migrate:mariadb -- --skip-files
  ```
- **Full sync (re-downloads all document files from Firebase):**
  ```bash
  cd /var/www/shiv-erp && npm run migrate:mariadb -- --full
  ```

*(You can also check any older automatic sync logs with `journalctl -u shiv-erp-sync.service -n 30 --no-pager`.)*

---

## Part 3: Full Code + Schema + Data Sync Commands (VPS)

Run these commands on your VPS after pushing the latest code from AI Studio to GitHub:

```bash
cd /var/www/shiv-erp
git pull
npm install --legacy-peer-deps
mariadb -u shiv_erp_user -p shiv_erp < mariadb/schema.sql
npm run migrate:mariadb
npm run build
pm2 restart shiv-erp
```

### What `npm run migrate:mariadb` now syncs (100% read-only on Firebase)
- Workspace Profile (including `customLoanClientNames` and owner profile photo)
- Workspace Members / Operators (name, phone, address, role, profile photo — existing VPS passwords & 2FA stay preserved)
- Work Orders & P.O. (including uploaded PDF files & multi-operator assignments)
- Earnest Money & SD Money (including EMD PDFs, interest rate, & multi-operator assignments)
- Inventory Monitor, Labour Payments, Vendors & Vendor Ledger, GST Details, Project Expenses, Loans & Loan Expenses, Bank Accounts & Bank Transactions, APDCL Tax Invoices, Project Bills, and Firm Documents (including binary files)
- Daily Expenses (`petty_cash_entries`) including bank account link, loan deduction link, legacy single operator, and multi-operator assignments
- Deleted records removed from MariaDB so counts and balances mirror Firebase exactly (pass `--keep-deleted` to retain VPS-only rows; VPS Operator/user accounts, passwords, and 2FA are always preserved and never deleted)

*(For newly synced operator accounts from Firebase, set their VPS login password from **Settings → Operator Accounts → Change Password** or via `npm run set-password:vps`.)*

---

## Alternative: Real-Time Instant Sync (Single Shared Database)

If you want **0-second real-time sync** between AI Studio and your VPS without running the manual sync command, you can configure your VPS `.env` with `VITE_DB_BACKEND=firebase` and rebuild (`npm run build && pm2 restart shiv-erp`). Both sites will then read and write directly to the same Firebase Cloud database (though data stays in Firebase rather than MariaDB).
