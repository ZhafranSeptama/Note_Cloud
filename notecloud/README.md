# NoteCloud (CloudNote) — Sistem Pencatatan Tugas & Inventaris

Aplikasi full-stack ringan untuk Tugas Besar Cloud Computing dengan arsitektur terpisah:

```
                 ┌──────────────────┐
  Browser ─────► │  Load Balancer   │  (Nginx, port 80)
                 └────────┬─────────┘
             ┌────────────┴────────────┐
     ┌───────▼───────┐         ┌───────▼───────┐
     │ Web Server 1  │         │ Web Server 2  │   (Node.js + PM2, port 3000)
     └───────┬───────┘         └───────┬───────┘
             └────────────┬────────────┘
                 ┌────────▼─────────┐
                 │ Database Server  │  (MySQL, port 3306)
                 └──────────────────┘
```

## Struktur Folder

```
notecloud/
├── public/
│   └── index.html      # Frontend (HTML + Vanilla JS + Tailwind CDN)
├── .env.example        # Template konfigurasi environment
├── package.json
├── schema.sql          # Skema database + 2 data dummy
├── server.js           # Backend Express + REST API
└── README.md
```

## Endpoint

| Method | Endpoint              | Keterangan                                  |
|--------|-----------------------|---------------------------------------------|
| GET    | `/health`             | Health check LB → `200 OK`                  |
| GET    | `/api/system-info`    | hostname, server_ip, db_status, latensi, db_host |
| GET    | `/api/items`          | Ambil semua item                            |
| GET    | `/api/items/:id`      | Ambil satu item                             |
| POST   | `/api/items`          | Tambah item `{ title, category }`           |
| PUT    | `/api/items/:id`      | Ubah `title` / `category` / `status`        |
| DELETE | `/api/items/:id`      | Hapus item                                  |

Setiap respons juga membawa header `X-Served-By: <hostname>`.

---

## 1. VM Database Server (MySQL)

```bash
sudo apt update && sudo apt install -y mysql-server

# Izinkan koneksi dari luar (bukan hanya localhost)
sudo sed -i 's/^bind-address.*/bind-address = 0.0.0.0/' /etc/mysql/mysql.conf.d/mysqld.cnf
sudo systemctl restart mysql

# Edit schema.sql: buka komentar bagian CREATE USER/GRANT & sesuaikan subnet, lalu:
sudo mysql < schema.sql

# Firewall: hanya izinkan Web Server mengakses port 3306
sudo ufw allow from 10.0.0.0/24 to any port 3306
```

## 2. VM Web Server (ulangi di setiap Web Server)

```bash
# Install Node.js 20 LTS
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs

# Salin proyek (git clone / scp), lalu:
cd ~/notecloud
npm install --omit=dev
cp .env.example .env
nano .env            # isi DB_HOST dengan IP private Database Server

# Uji koneksi DB tanpa PM2 (Ctrl+C untuk berhenti)
node server.js
```

Opsional — beri hostname berbeda per VM agar perpindahan server mudah terlihat:

```bash
sudo hostnamectl set-hostname web-server-1   # di VM kedua: web-server-2
```

## 3. Menjalankan dengan PM2

```bash
sudo npm install -g pm2

pm2 start server.js --name notecloud     # jalankan di background
pm2 status                               # cek status
pm2 logs notecloud                       # lihat log realtime
pm2 restart notecloud                    # restart (mis. setelah ubah .env)
pm2 stop notecloud                       # hentikan
pm2 delete notecloud                     # hapus dari daftar PM2

# Auto-start saat VM reboot
pm2 startup systemd      # jalankan perintah sudo yang dicetak oleh output ini
pm2 save
```

Tes lokal:

```bash
curl http://localhost:3000/health
curl http://localhost:3000/api/system-info
```

## 4. VM Load Balancer (Nginx)

```bash
sudo apt install -y nginx
sudo nano /etc/nginx/sites-available/notecloud
```

```nginx
upstream notecloud_backend {
    # round-robin (default)
    server 10.0.0.11:3000 max_fails=3 fail_timeout=10s;
    server 10.0.0.12:3000 max_fails=3 fail_timeout=10s;
}

server {
    listen 80;
    server_name _;

    location / {
        proxy_pass http://notecloud_backend;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_next_upstream error timeout http_502 http_503;
    }

    location /health {
        proxy_pass http://notecloud_backend;
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/notecloud /etc/nginx/sites-enabled/
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx

# Uji round-robin: hostname harus bergantian
for i in 1 2 3 4; do curl -s http://<IP_LB>/api/system-info | grep -o '"hostname":"[^"]*"'; done
```

Jika memakai Load Balancer bawaan cloud (AWS ALB, GCP LB, Azure LB, dll.), arahkan health check ke path `/health`, port `3000`, expected status `200`.

## Skenario Demo

1. Buka `http://<IP_LB>` → klik **Refresh Info** berkali-kali; hostname berganti dan tercatat di "Riwayat Server".
2. `pm2 stop notecloud` di Web Server 1 → LB otomatis hanya mengarah ke Web Server 2 (high availability).
3. `sudo systemctl stop mysql` di DB Server → banner menunjukkan **Disconnected**, aplikasi tetap hidup (API data mengembalikan 503).
