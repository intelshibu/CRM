# Running Shiv Enterprise ERP on Ubuntu 26 VPS with MariaDB

This guide switches your VPS deployment from Firebase Cloud Firestore to your local MariaDB database while keeping your Firebase Cloud database **100% untouched**.

---

## 1. Pull latest code and install dependencies

```bash
cd /path/to/your/app
git pull
npm install
```

---

## 2. Create the MariaDB database tables

Make sure you have already created the `shiv_erp` database and `shiv_erp_user` account in MariaDB, then load the schema:

```bash
mariadb -u shiv_erp_user -p shiv_erp < mariadb/schema.sql
```

---

## 3. Configure `.env` on your VPS

Create or edit `.env` in the project root:

```env
VITE_DB_BACKEND=mariadb
PORT=3000
MARIADB_HOST=127.0.0.1
MARIADB_PORT=3306
MARIADB_USER=shiv_erp_user
MARIADB_PASSWORD=YOUR_MARIADB_PASSWORD
MARIADB_DATABASE=shiv_erp
SESSION_SECRET=REPLACE_WITH_A_LONG_RANDOM_STRING
```

> Generate a strong `SESSION_SECRET` with:
> `openssl rand -hex 32`

---

## 4. Migrate existing data from Firebase Cloud (Read-Only)

Run the one-time migration script. It signs in with your Firebase email and password, copies all collections and uploaded official documents into MariaDB, and leaves Firebase completely unmodified:

```bash
npm run migrate:mariadb
```

Your existing Firebase email and password will now log you directly into the MariaDB VPS app with all your migrated data.

---

## 5. Build and start the VPS server

```bash
npm run build
npm run start:vps
```

To keep it running in the background with PM2:

```bash
pm2 start npm --name "shiv-erp" -- run start:vps
pm2 save
```

If you ever need to reset your VPS login password later:

```bash
npm run set-password:vps
```
