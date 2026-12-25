import fs from 'node:fs';
import path from 'node:path';
import { jsPDF } from 'jspdf';
import autoTableModule from 'jspdf-autotable';

const autoTable =
  typeof autoTableModule === 'function'
    ? autoTableModule
    : (autoTableModule as unknown as { default: typeof autoTableModule }).default;

const NAVY: [number, number, number] = [15, 23, 42];
const SLATE: [number, number, number] = [51, 65, 85];
const MUTED: [number, number, number] = [100, 116, 139];
const CRIMSON: [number, number, number] = [185, 28, 28];
const BLUE: [number, number, number] = [29, 78, 216];
const CODE_BG: [number, number, number] = [241, 245, 249];
const CODE_BORDER: [number, number, number] = [203, 213, 225];
const CALLOUT_BG: [number, number, number] = [239, 246, 255];
const CALLOUT_BORDER: [number, number, number] = [147, 197, 253];
const WARN_BG: [number, number, number] = [254, 242, 242];
const WARN_BORDER: [number, number, number] = [252, 165, 165];
const TIP_BG: [number, number, number] = [236, 253, 245];
const TIP_BORDER: [number, number, number] = [110, 231, 183];

const MARGIN = 36;
const TOP_SAFE = 44;
const BOTTOM_SAFE = 38;

class GuidePdfBuilder {
  doc: jsPDF;
  pageWidth: number;
  pageHeight: number;
  contentWidth: number;
  y: number;

  constructor() {
    this.doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
    this.pageWidth = this.doc.internal.pageSize.getWidth();
    this.pageHeight = this.doc.internal.pageSize.getHeight();
    this.contentWidth = this.pageWidth - MARGIN * 2;
    this.y = MARGIN;
  }

  ensureSpace(heightNeeded: number) {
    if (this.y + heightNeeded > this.pageHeight - BOTTOM_SAFE) {
      this.doc.addPage();
      this.y = TOP_SAFE;
    }
  }

  drawBrandBarsOnAllPages() {
    const total = this.doc.getNumberOfPages();
    for (let p = 1; p <= total; p++) {
      this.doc.setPage(p);
      // Top accent bar
      this.doc.setFillColor(...NAVY);
      this.doc.rect(0, 0, this.pageWidth * 0.78, 5, 'F');
      this.doc.setFillColor(...CRIMSON);
      this.doc.rect(this.pageWidth * 0.78, 0, this.pageWidth * 0.22, 5, 'F');

      // Running header on pages 2+
      if (p > 1) {
        this.doc.setFont('helvetica', 'bold');
        this.doc.setFontSize(7.5);
        this.doc.setTextColor(...NAVY);
        this.doc.text('SHIV ENTERPRISE ERP', MARGIN, 24);
        this.doc.setFont('helvetica', 'normal');
        this.doc.setTextColor(...MUTED);
        this.doc.text('VPS-to-VPS Complete Migration Guide (App + MariaDB Database)', this.pageWidth - MARGIN, 24, { align: 'right' });
        this.doc.setDrawColor(...CODE_BORDER);
        this.doc.setLineWidth(0.5);
        this.doc.line(MARGIN, 30, this.pageWidth - MARGIN, 30);
      }

      // Footer line & metadata
      const fy = this.pageHeight - 24;
      this.doc.setDrawColor(...CODE_BORDER);
      this.doc.setLineWidth(0.5);
      this.doc.line(MARGIN, fy - 10, this.pageWidth - MARGIN, fy - 10);

      this.doc.setFont('helvetica', 'normal');
      this.doc.setFontSize(7.5);
      this.doc.setTextColor(...MUTED);
      this.doc.text('M/S Shiv Enterprise  |  Complete VPS Migration Runbook', MARGIN, fy);
      this.doc.text(`Page ${p} of ${total}`, this.pageWidth - MARGIN, fy, { align: 'right' });

      // Bottom accent bar
      this.doc.setFillColor(...CRIMSON);
      this.doc.rect(0, this.pageHeight - 4, this.pageWidth * 0.22, 4, 'F');
      this.doc.setFillColor(...NAVY);
      this.doc.rect(this.pageWidth * 0.22, this.pageHeight - 4, this.pageWidth * 0.78, 4, 'F');
    }
  }

  coverHeader() {
    // Letterhead box
    this.doc.setFillColor(248, 250, 252);
    this.doc.rect(MARGIN, 22, this.contentWidth, 88, 'F');
    this.doc.setDrawColor(...NAVY);
    this.doc.setLineWidth(1.1);
    this.doc.rect(MARGIN, 22, this.contentWidth, 88);
    // Left crimson stripe
    this.doc.setFillColor(...CRIMSON);
    this.doc.rect(MARGIN, 22, 5, 88, 'F');

    this.doc.setFont('helvetica', 'bold');
    this.doc.setFontSize(17);
    this.doc.setTextColor(...NAVY);
    this.doc.text('M/S SHIV ENTERPRISE', MARGIN + 18, 48);

    this.doc.setFont('helvetica', 'bold');
    this.doc.setFontSize(12);
    this.doc.setTextColor(...CRIMSON);
    this.doc.text('Complete VPS-to-VPS Migration Guide', MARGIN + 18, 68);

    this.doc.setFont('helvetica', 'normal');
    this.doc.setFontSize(8.5);
    this.doc.setTextColor(...SLATE);
    this.doc.text('Moving the Entire Shiv Enterprise ERP Package, MariaDB Database, Uploaded Documents, Nginx, SSL & PM2', MARGIN + 18, 84);
    this.doc.setTextColor(...MUTED);
    this.doc.text('Barthakur Mill Road, Ulubari, Guwahati - 781007  |  hello@shiventerprise.org  |  Updated: December 2026', MARGIN + 18, 99);

    this.y = 128;
  }

  sectionHeading(number: string, title: string) {
    this.ensureSpace(120);
    this.y += 8;
    this.doc.setFillColor(...NAVY);
    this.doc.roundedRect(MARGIN, this.y, 22, 18, 2, 2, 'F');
    this.doc.setFont('helvetica', 'bold');
    this.doc.setFontSize(9.5);
    this.doc.setTextColor(255, 255, 255);
    this.doc.text(number, MARGIN + 11, this.y + 12.2, { align: 'center' });

    this.doc.setFont('helvetica', 'bold');
    this.doc.setFontSize(12);
    this.doc.setTextColor(...NAVY);
    this.doc.text(title, MARGIN + 29, this.y + 12.8);

    this.doc.setDrawColor(...CRIMSON);
    this.doc.setLineWidth(1);
    this.doc.line(MARGIN, this.y + 23, MARGIN + this.contentWidth, this.y + 23);
    this.y += 33;
  }

  subHeading(title: string, minSpace = 110) {
    this.ensureSpace(minSpace);
    this.y += 4;
    this.doc.setFont('helvetica', 'bold');
    this.doc.setFontSize(9.5);
    this.doc.setTextColor(...BLUE);
    this.doc.text(title, MARGIN, this.y + 9);
    this.y += 16;
  }

  paragraph(text: string, opts?: { color?: [number, number, number]; size?: number; bold?: boolean }) {
    const size = opts?.size ?? 8.5;
    this.doc.setFont('helvetica', opts?.bold ? 'bold' : 'normal');
    this.doc.setFontSize(size);
    this.doc.setTextColor(...(opts?.color ?? SLATE));
    const lines = this.doc.splitTextToSize(text, this.contentWidth) as string[];
    const lineH = size * 1.38;
    this.ensureSpace(lines.length * lineH + 6);
    this.doc.text(lines, MARGIN, this.y + size);
    this.y += lines.length * lineH + 5;
  }

  bullets(items: string[]) {
    const size = 8.4;
    const lineH = size * 1.38;
    for (const item of items) {
      this.doc.setFont('helvetica', 'normal');
      this.doc.setFontSize(size);
      this.doc.setTextColor(...SLATE);
      const lines = this.doc.splitTextToSize(item, this.contentWidth - 14) as string[];
      this.ensureSpace(lines.length * lineH + 4);
      this.doc.setFillColor(...CRIMSON);
      this.doc.circle(MARGIN + 4, this.y + 5.5, 1.7, 'F');
      this.doc.text(lines, MARGIN + 12, this.y + size);
      this.y += lines.length * lineH + 3.2;
    }
    this.y += 3;
  }

  codeBlock(lines: string[], label?: string) {
    const fontSize = 7.4;
    const lineH = 10.6;
    const padX = 10;
    const padY = 8;
    const labelH = label ? 14 : 0;
    const wrapped: string[] = [];
    this.doc.setFont('courier', 'normal');
    this.doc.setFontSize(fontSize);
    for (const line of lines) {
      const chunks = this.doc.splitTextToSize(line || ' ', this.contentWidth - padX * 2) as string[];
      wrapped.push(...chunks);
    }
    const totalH = labelH + wrapped.length * lineH + padY * 2;
    this.ensureSpace(Math.min(totalH + 8, 220));

    // Render box
    this.doc.setFillColor(...CODE_BG);
    this.doc.setDrawColor(...CODE_BORDER);
    this.doc.setLineWidth(0.6);
    this.doc.roundedRect(MARGIN, this.y, this.contentWidth, totalH, 3, 3, 'FD');

    let cy = this.y + padY;
    if (label) {
      this.doc.setFont('helvetica', 'bold');
      this.doc.setFontSize(7);
      this.doc.setTextColor(...NAVY);
      this.doc.text(label.toUpperCase(), MARGIN + padX, cy + 5);
      cy += labelH;
    }

    this.doc.setFont('courier', 'normal');
    this.doc.setFontSize(fontSize);
    this.doc.setTextColor(15, 23, 42);
    for (const wLine of wrapped) {
      this.doc.text(wLine, MARGIN + padX, cy + 6.5);
      cy += lineH;
    }

    this.y += totalH + 6;
  }

  callout(title: string, body: string, kind: 'info' | 'warn' | 'tip' = 'info') {
    const bg = kind === 'warn' ? WARN_BG : kind === 'tip' ? TIP_BG : CALLOUT_BG;
    const border = kind === 'warn' ? WARN_BORDER : kind === 'tip' ? TIP_BORDER : CALLOUT_BORDER;
    const titleColor: [number, number, number] =
      kind === 'warn' ? CRIMSON : kind === 'tip' ? [4, 120, 87] : BLUE;

    this.doc.setFont('helvetica', 'normal');
    this.doc.setFontSize(8);
    const lines = this.doc.splitTextToSize(body, this.contentWidth - 20) as string[];
    const h = 16 + lines.length * 11 + 8;
    this.ensureSpace(h + 6);

    this.doc.setFillColor(...bg);
    this.doc.setDrawColor(...border);
    this.doc.setLineWidth(0.7);
    this.doc.roundedRect(MARGIN, this.y, this.contentWidth, h, 3, 3, 'FD');

    this.doc.setFillColor(...titleColor);
    this.doc.rect(MARGIN, this.y, 3.5, h, 'F');

    this.doc.setFont('helvetica', 'bold');
    this.doc.setFontSize(8);
    this.doc.setTextColor(...titleColor);
    this.doc.text(title, MARGIN + 11, this.y + 12.5);

    this.doc.setFont('helvetica', 'normal');
    this.doc.setFontSize(7.9);
    this.doc.setTextColor(...SLATE);
    this.doc.text(lines, MARGIN + 11, this.y + 23.5);

    this.y += h + 8;
  }

  table(head: string[], body: string[][], colWidths?: Record<number, number>) {
    this.ensureSpace(50);
    const columnStyles: Record<number, { cellWidth?: number; font?: string }> = {};
    if (colWidths) {
      for (const [k, v] of Object.entries(colWidths)) {
        columnStyles[Number(k)] = { cellWidth: v };
      }
    }
    autoTable(this.doc, {
      startY: this.y,
      margin: { left: MARGIN, right: MARGIN, top: TOP_SAFE, bottom: BOTTOM_SAFE },
      head: [head],
      body,
      theme: 'grid',
      styles: {
        font: 'helvetica',
        fontSize: 7.6,
        cellPadding: 3.4,
        textColor: SLATE,
        lineColor: CODE_BORDER,
        lineWidth: 0.45,
        valign: 'top',
      },
      headStyles: {
        fillColor: NAVY,
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: 7.8,
      },
      alternateRowStyles: {
        fillColor: [248, 250, 252],
      },
      columnStyles,
    });
    const lastAuto = (this.doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable;
    this.y = (lastAuto?.finalY ?? this.y + 40) + 10;
  }
}

function buildGuide(): void {
  const pdf = new GuidePdfBuilder();

  pdf.coverHeader();

  pdf.paragraph(
    'This step-by-step runbook explains how to migrate your entire Shiv Enterprise ERP installation—including application source code, built frontend, environment secrets, MariaDB database (all records + uploaded document binaries), PM2 process manager, Nginx reverse proxy, and Let\'s Encrypt SSL—from one Ubuntu VPS to a completely new VPS with minimal downtime and zero data loss.',
  );

  // Architecture Summary Table
  pdf.sectionHeading('0', 'System Architecture Overview');
  pdf.table(
    ['Component', 'Current Standard Setting', 'Notes for Migration'],
    [
      ['App Directory', '/var/www/shiv-erp', 'Contains React + Express app, server.ts, scripts, and .env'],
      ['Runtime & Start Script', 'Node.js 20/22 LTS  |  npm run start:vps', 'Runs NODE_ENV=production tsx server.ts on port 3000'],
      ['Database Engine', 'MariaDB (database: shiv_erp)', 'User: shiv_erp_user  |  Charset: utf8mb4_unicode_ci (19 tables)'],
      ['Uploaded Documents', 'Inside MariaDB (firm_document_files)', 'Stored as binary blobs — included in mariadb-dump with --hex-blob'],
      ['Process Manager', 'PM2 (process name: shiv-erp)', 'Must be restarted after every code/env change'],
      ['Reverse Proxy & SSL', 'Nginx + Certbot (Let\'s Encrypt)', 'Set client_max_body_size 75M to match Express 75mb limit'],
      ['Schema Auto-Checks', 'Built into server/routes.ts startup', 'Auto-ensures bank_accounts, bank_transactions, project_bills, petty_cash_entries & operator columns'],
    ],
    { 0: 115, 1: 185 },
  );

  pdf.callout(
    'Good News About Uploaded Files',
    'All official documents (PDFs/images uploaded in the Firm Documents module) are stored inside the MariaDB table firm_document_files rather than scattered on disk. Using mariadb-dump --hex-blob backs up 100% of your ERP records and uploaded files in a single SQL file.',
    'tip',
  );

  // Phase 1
  pdf.sectionHeading('1', 'Pre-Migration Checklist');
  pdf.bullets([
    'Have SSH root (or sudo) access to both the OLD VPS and the NEW VPS.',
    'Confirm the NEW VPS runs Ubuntu 22.04, 24.04, or 26.04 LTS with at least 1 GB RAM (2 GB+ recommended for npm run build) and 20 GB free disk space.',
    'Note your current domain name (e.g., erp.shiventerprise.org) and your DNS provider login.',
    'Lower your domain\'s DNS A-record TTL to 300 seconds (5 minutes) a few hours before switching, so cutover is nearly instant.',
    'Keep the OLD VPS running and untouched for at least 48–72 hours after cutover as an instant rollback safety net.',
  ]);

  // Phase 2
  pdf.sectionHeading('2', 'Backup & Export Everything from the OLD VPS');
  pdf.subHeading('2.1 Inspect current setup & pause writes briefly');
  pdf.paragraph('SSH into your OLD VPS. Confirm your running PM2 process name and database name, then briefly pause the app while dumping the database so no half-written transactions occur.');
  pdf.codeBlock(
    [
      'cd /var/www/shiv-erp',
      'pm2 list',
      'grep MARIADB_DATABASE .env',
      'pm2 stop shiv-erp',
    ],
    'OLD VPS — Pause App Briefly',
  );

  pdf.subHeading('2.2 Create a complete MariaDB dump (including binary files)');
  pdf.codeBlock(
    [
      'mkdir -p /root/shiv-erp-migration',
      'sudo mariadb-dump \\',
      '  --single-transaction \\',
      '  --routines --triggers --events \\',
      '  --hex-blob \\',
      '  --default-character-set=utf8mb4 \\',
      '  shiv_erp > /root/shiv-erp-migration/shiv_erp_full.sql',
      '',
      'ls -lh /root/shiv-erp-migration/shiv_erp_full.sql',
    ],
    'OLD VPS — Export Full MariaDB Database',
  );
  pdf.callout(
    'Do Not Skip --hex-blob',
    'Without --hex-blob, binary files stored in firm_document_files (PDFs and scanned certificates) can become corrupted during SQL export/import.',
    'warn',
  );

  pdf.subHeading('2.3 Package the entire app directory, .env & Nginx config');
  pdf.paragraph('Exclude node_modules and dist so the archive is fast and small (they will be cleanly rebuilt on the NEW VPS).');
  pdf.codeBlock(
    [
      'sudo cp /etc/nginx/sites-available/* /root/shiv-erp-migration/ 2>/dev/null || true',
      '',
      'sudo tar -czf /root/shiv-erp-migration/shiv-erp-app.tar.gz \\',
      '  --exclude="node_modules" \\',
      '  --exclude="dist" \\',
      '  -C /var/www shiv-erp',
      '',
      'cd /root/shiv-erp-migration && sha256sum shiv_erp_full.sql shiv-erp-app.tar.gz > checksums.sha256',
      'ls -lh /root/shiv-erp-migration/',
    ],
    'OLD VPS — Archive App Package & Checksums',
  );

  pdf.subHeading('2.4 Transfer the migration bundle to the NEW VPS & restart OLD VPS');
  pdf.paragraph('Replace NEW_VPS_IP with your new server\'s public IP address. Once transferred, start the OLD VPS app again so users keep working while you prepare the NEW VPS.');
  pdf.codeBlock(
    [
      'scp -r /root/shiv-erp-migration root@NEW_VPS_IP:/root/',
      '',
      '# Resume OLD VPS immediately while setting up NEW VPS',
      'pm2 start shiv-erp',
    ],
    'OLD VPS — Copy to NEW VPS & Resume',
  );

  // Phase 3
  pdf.sectionHeading('3', 'Prepare the NEW VPS');
  pdf.subHeading('3.1 Update Ubuntu and install core system packages');
  pdf.codeBlock(
    [
      'sudo apt update && sudo apt upgrade -y',
      'sudo apt install -y curl git unzip ufw mariadb-server nginx certbot python3-certbot-nginx',
      '',
      '# Verify transfer integrity',
      'cd /root/shiv-erp-migration && sha256sum -c checksums.sha256',
    ],
    'NEW VPS — Base Packages & Integrity Check',
  );

  pdf.subHeading('3.2 Install Node.js 22 LTS and PM2');
  pdf.codeBlock(
    [
      'curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -',
      'sudo apt install -y nodejs',
      'node -v && npm -v',
      '',
      'sudo npm install -g pm2',
    ],
    'NEW VPS — Node.js 22 & PM2',
  );

  pdf.subHeading('3.3 Configure firewall (UFW)');
  pdf.codeBlock(
    [
      'sudo ufw allow OpenSSH',
      'sudo ufw allow "Nginx Full"',
      'sudo ufw --force enable',
      'sudo ufw status',
    ],
    'NEW VPS — Firewall Setup',
  );

  // Phase 4
  pdf.sectionHeading('4', 'Create & Restore MariaDB Database on NEW VPS');
  pdf.subHeading('4.1 Secure MariaDB and create database + user');
  pdf.paragraph('Run the secure setup first, then create the shiv_erp database and user matching the MARIADB_PASSWORD stored in your .env file.');
  pdf.codeBlock(
    [
      'sudo mariadb-secure-installation',
      '',
      'sudo mariadb <<\'SQL\'',
      'CREATE DATABASE IF NOT EXISTS shiv_erp',
      '  CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;',
      'CREATE USER IF NOT EXISTS \'shiv_erp_user\'@\'127.0.0.1\' IDENTIFIED BY \'YOUR_STRONG_PASSWORD\';',
      'CREATE USER IF NOT EXISTS \'shiv_erp_user\'@\'localhost\' IDENTIFIED BY \'YOUR_STRONG_PASSWORD\';',
      'GRANT ALL PRIVILEGES ON shiv_erp.* TO \'shiv_erp_user\'@\'127.0.0.1\';',
      'GRANT ALL PRIVILEGES ON shiv_erp.* TO \'shiv_erp_user\'@\'localhost\';',
      'FLUSH PRIVILEGES;',
      'SQL',
    ],
    'NEW VPS — Create Database & User',
  );

  pdf.subHeading('4.2 Increase MariaDB packet limit (for large uploaded PDFs)');
  pdf.paragraph('Because binary documents up to tens of MB are stored in firm_document_files, set max_allowed_packet = 128M before importing.');
  pdf.codeBlock(
    [
      "sudo tee /etc/mysql/mariadb.conf.d/99-shiv-erp.cnf > /dev/null << 'EOF'",
      '[mysqld]',
      'max_allowed_packet = 128M',
      'character-set-server = utf8mb4',
      'collation-server = utf8mb4_unicode_ci',
      'EOF',
      'sudo systemctl restart mariadb',
    ],
    'NEW VPS — MariaDB Packet Size & UTF-8 Config',
  );

  pdf.subHeading('4.3 Import the full SQL dump & verify row counts', 180);
  pdf.codeBlock(
    [
      'sudo mariadb --max_allowed_packet=128M shiv_erp < /root/shiv-erp-migration/shiv_erp_full.sql',
      '',
      '# Quick row count verification',
      'sudo mariadb shiv_erp -e "',
      '  SELECT \'users\' AS tbl, COUNT(*) AS cnt FROM users',
      '  UNION ALL SELECT \'work_orders\', COUNT(*) FROM work_orders',
      '  UNION ALL SELECT \'project_expenses\', COUNT(*) FROM project_expenses',
      '  UNION ALL SELECT \'petty_cash_entries\', COUNT(*) FROM petty_cash_entries',
      '  UNION ALL SELECT \'bank_accounts\', COUNT(*) FROM bank_accounts',
      '  UNION ALL SELECT \'bank_transactions\', COUNT(*) FROM bank_transactions',
      '  UNION ALL SELECT \'invoices\', COUNT(*) FROM invoices',
      '  UNION ALL SELECT \'project_bills\', COUNT(*) FROM project_bills',
      '  UNION ALL SELECT \'loans\', COUNT(*) FROM loans',
      '  UNION ALL SELECT \'loan_expenses\', COUNT(*) FROM loan_expenses',
      '  UNION ALL SELECT \'firm_documents\', COUNT(*) FROM firm_documents',
      '  UNION ALL SELECT \'firm_document_files\', COUNT(*) FROM firm_document_files;"',
    ],
    'NEW VPS — Import Dump & Verify Data',
  );

  pdf.callout(
    'Starting Fresh or Syncing Read-Only from Firebase Cloud',
    'To initialize schema or apply updates cleanly, run: mariadb -u shiv_erp_user -p shiv_erp < /var/www/shiv-erp/mariadb/schema.sql. Then run npm run migrate:mariadb to sync all ERP modules read-only from Firebase Cloud (Work Orders, EMD/SD, Inventory, Labour, Vendors, GST, Project & Daily Expenses with multi-operators, Loans, Bank Accounts & Statements, APDCL Invoices with GST Hold/Release, Project Bills, and Firm Documents). Existing VPS Operator accounts, passwords, and 2FA are always preserved and never deleted.',
    'info',
  );

  // Phase 5
  pdf.sectionHeading('5', 'Deploy Application Package & Environment on NEW VPS');
  pdf.subHeading('5.1 Extract the app into /var/www/shiv-erp');
  pdf.codeBlock(
    [
      'sudo mkdir -p /var/www',
      'sudo tar -xzf /root/shiv-erp-migration/shiv-erp-app.tar.gz -C /var/www/',
      'cd /var/www/shiv-erp',
      'chmod 600 .env',
    ],
    'NEW VPS — Extract App & Secure .env',
  );

  pdf.subHeading('5.2 Verify .env Configuration Reference');
  pdf.paragraph('Inspect /var/www/shiv-erp/.env with nano .env and confirm every required variable below is set accurately:');
  pdf.table(
    ['Variable', 'Example / Default', 'Purpose'],
    [
      ['VITE_DB_BACKEND', 'mariadb', 'Switches frontend + server to MariaDB VPS mode'],
      ['PORT', '3000', 'Internal Express HTTP port (Nginx proxies to this)'],
      ['MARIADB_HOST / PORT', '127.0.0.1 / 3306', 'Local MariaDB connection host and port'],
      ['MARIADB_DATABASE', 'shiv_erp', 'Database name created in Phase 4'],
      ['MARIADB_USER / PASSWORD', 'shiv_erp_user / (strong)', 'Must match the password set in Phase 4.1'],
      ['SESSION_SECRET', 'openssl rand -hex 32', 'Long random string used to sign login sessions'],
      ['APP_URL', 'https://your-domain.com', 'Public URL used in password-reset links'],
      ['SMTP_HOST / PORT / SECURE', 'smtp.gmail.com / 587 / false', 'SMTP server for Forgot Password emails'],
      ['SMTP_USER / PASS / FROM', 'Gmail + App Password', 'Use Google 2-Step App Password, not account login'],
      ['FIREBASE_EMAIL / PASSWORD', 'Optional', 'Only needed for non-interactive npm run migrate:mariadb'],
    ],
    { 0: 132, 1: 130 },
  );

  pdf.subHeading('5.3 Install dependencies, build frontend & start with PM2', 180);
  pdf.codeBlock(
    [
      'cd /var/www/shiv-erp',
      'npm install --legacy-peer-deps',
      'npm run build',
      '',
      'pm2 start npm --name "shiv-erp" -- run start:vps',
      'pm2 save',
      'pm2 startup systemd   # Copy & run the sudo command PM2 prints!',
      '',
      '# Confirm server is healthy on port 3000',
      'pm2 logs shiv-erp --lines 20 --nostream',
      'curl -I http://127.0.0.1:3000',
    ],
    'NEW VPS — Build & Start with PM2',
  );

  pdf.callout(
    'Automatic Schema Check on Startup',
    'When server.ts starts, server/routes.ts automatically checks and adds missing tables/columns (such as users TOTP/photo/permissions, bank_accounts, bank_transactions, project_bills, petty_cash_entries multi-operator & loan columns, security_deposits.circle_name, project_expenses.status, sd_reminder_emails, and loan_expenses). Always restart PM2 after deploying code updates so the running Node process loads the latest routes.',
    'tip',
  );

  // Phase 6
  pdf.sectionHeading('6', 'Configure Nginx Reverse Proxy, DNS & SSL');
  pdf.subHeading('6.1 Create Nginx site config (with 75M upload limit)');
  pdf.paragraph('Replace erp.yourdomain.com with your actual domain name. The client_max_body_size 75M setting matches the Express JSON body limit in server.ts.');
  pdf.codeBlock(
    [
      "sudo tee /etc/nginx/sites-available/shiv-erp > /dev/null << 'EOF'",
      'server {',
      '    listen 80;',
      '    server_name erp.yourdomain.com;',
      '',
      '    client_max_body_size 75M;',
      '',
      '    location / {',
      '        proxy_pass http://127.0.0.1:3000;',
      '        proxy_http_version 1.1;',
      '        proxy_set_header Upgrade $http_upgrade;',
      '        proxy_set_header Connection "upgrade";',
      '        proxy_set_header Host $host;',
      '        proxy_set_header X-Real-IP $remote_addr;',
      '        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;',
      '        proxy_set_header X-Forwarded-Proto $scheme;',
      '        proxy_read_timeout 120s;',
      '    }',
      '}',
      'EOF',
      '',
      'sudo ln -sf /etc/nginx/sites-available/shiv-erp /etc/nginx/sites-enabled/shiv-erp',
      'sudo rm -f /etc/nginx/sites-enabled/default',
      'sudo nginx -t && sudo systemctl reload nginx',
    ],
    'NEW VPS — Nginx Reverse Proxy Configuration',
  );

  pdf.subHeading('6.2 Switch DNS & enable HTTPS with Let\'s Encrypt');
  pdf.bullets([
    'In your domain registrar/DNS panel (Cloudflare, Hostinger, GoDaddy, etc.), change the A-record for your domain to point to NEW_VPS_IP.',
    'Wait 2–10 minutes for propagation, verify with: ping -c 2 erp.yourdomain.com (or dig +short erp.yourdomain.com).',
    'Once it resolves to NEW_VPS_IP, issue your free SSL certificate:',
  ]);
  pdf.codeBlock(
    [
      'sudo certbot --nginx -d erp.yourdomain.com',
      'sudo certbot renew --dry-run',
    ],
    'NEW VPS — Enable HTTPS & Verify Auto-Renewal',
  );

  // Phase 7
  pdf.sectionHeading('7', 'Post-Migration Verification, Daily Backups & Cleanup');
  pdf.subHeading('7.1 End-to-End Verification Checklist');
  pdf.table(
    ['Test', 'Expected Result'],
    [
      ['Login & Operator Accounts', 'Admin and Operator accounts sign in with existing passwords & 2FA; refresh page stays logged in.'],
      ['Daily & Project Expenses', 'Daily Expenses (Bank/Cash/None, Loan deduction, multi-operators) and Project Expenses match OLD VPS.'],
      ['Bank Accounts & Statements', 'Balances, manual Credit/Debit entries, and linked Bank Statement rows match accurately.'],
      ['APDCL Invoices & Bills', 'Rounded dashboard totals, GST Hold/Release status, and Project Bills render accurately.'],
      ['Loans & Loan Expenses', 'Existing loans, repayments, and Expenses from Loan Amount render with accurate remaining balances.'],
      ['Official Documents', 'Open/download an existing uploaded PDF or certificate to confirm firm_document_files blobs are intact.'],
      ['PDF & Excel Exports', 'Export Daily Expenses PDF/CSV, Bank Accounts & Statements PDF/Excel, Tax Invoice & Register PDFs cleanly.'],
      ['Forgot Password / SMTP', 'Trigger password reset email (if SMTP configured) and confirm delivery.'],
      ['Logs & Errors', 'pm2 logs shiv-erp shows zero database errors or missing-column warnings.'],
    ],
    { 0: 155 },
  );

  pdf.subHeading('7.2 Optional: Set up automated daily MariaDB backups (cron)');
  pdf.codeBlock(
    [
      'sudo mkdir -p /var/backups/shiv-erp',
      'sudo crontab -e',
      '',
      '# Add this line to back up every night at 2:30 AM and keep 14 days:',
      '30 2 * * * mariadb-dump --single-transaction --hex-blob shiv_erp | gzip > /var/backups/shiv-erp/shiv_erp_$(date +\\%F).sql.gz && find /var/backups/shiv-erp -name "*.sql.gz" -mtime +14 -delete',
    ],
    'NEW VPS — Automated Nightly Backup Cron',
  );

  pdf.subHeading('7.3 Security Cleanup (After 48–72 Hours of Smooth Operation)');
  pdf.bullets([
    'Verify all users are actively using the NEW VPS and no stale writes are hitting the OLD VPS.',
    'Remove the plaintext migration archives containing .env and SQL dumps from both servers: rm -rf /root/shiv-erp-migration',
    'Once satisfied, take one final snapshot if desired, then cancel/decommission the OLD VPS.',
  ]);

  // Phase 8 - Troubleshooting
  pdf.sectionHeading('8', 'Quick Troubleshooting & Maintenance Reference');
  pdf.table(
    ['Issue', 'Cause & Fix'],
    [
      [
        'Unknown column \'status\' in \'INSERT INTO\'',
        'MariaDB table predates the status column. Run the updated npm run migrate:mariadb, or run:\nALTER TABLE project_expenses ADD COLUMN status VARCHAR(16) NOT NULL DEFAULT \'Paid\' AFTER payment_mode;',
      ],
      [
        'Editing Status reverts back to Paid',
        'Old Node server process is still running in RAM. Rebuild and restart:\ncd /var/www/shiv-erp && npm run build && pm2 restart shiv-erp',
      ],
      [
        '413 Request Entity Too Large on upload',
        'Nginx default limit is 1M. Ensure client_max_body_size 75M; is inside the server {} block, then sudo nginx -t && sudo systemctl reload nginx.',
      ],
      [
        'ER_ACCESS_DENIED_ERROR for shiv_erp_user',
        'Password or host mismatch between .env and MariaDB grants. Check MARIADB_HOST=127.0.0.1 and verify password with mariadb -u shiv_erp_user -p -h 127.0.0.1 shiv_erp.',
      ],
      [
        'Forgot VPS login password',
        'Reset directly from SSH: cd /var/www/shiv-erp && npm run set-password:vps',
      ],
      [
        'Deploy code + schema updates from GitHub',
        'cd /var/www/shiv-erp && git pull && npm install --legacy-peer-deps && mariadb -u shiv_erp_user -p shiv_erp < mariadb/schema.sql && npm run build && pm2 restart shiv-erp',
      ],
      [
        'Sync latest records from Firebase Cloud',
        'Normal: npm run migrate:mariadb  |  Fast (no files): npm run migrate:mariadb -- --skip-files  |  Full: npm run migrate:mariadb -- --full\n(100% read-only on Firebase; preserves VPS Operator accounts, passwords, and 2FA.)',
      ],
      [
        'Manage VPS Operator passwords / 2FA',
        'Set or reset passwords in Settings -> Operator Accounts -> Change Password, or via SSH: npm run set-password:vps',
      ],
    ],
    { 0: 165 },
  );

  pdf.callout(
    'Zero-Loss Final Sync Tip (If Users Kept Working on OLD VPS)',
    'If you took time setting up the NEW VPS and users entered new records on the OLD VPS before DNS cutover, briefly stop PM2 on the OLD VPS, take one fresh mariadb-dump --single-transaction --hex-blob shiv_erp > final.sql, copy it to the NEW VPS, import it, and then switch the DNS A-record immediately.',
    'info',
  );

  pdf.drawBrandBarsOnAllPages();

  const outDir = path.resolve(process.cwd(), 'public');
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, 'Shiv-Enterprise-ERP-VPS-Migration-Guide.pdf');
  const buf = Buffer.from(pdf.doc.output('arraybuffer'));
  fs.writeFileSync(outPath, buf);
  console.log(`Generated ${outPath} (${Math.round(buf.length / 1024)} KB, ${pdf.doc.getNumberOfPages()} pages)`);
}

buildGuide();
