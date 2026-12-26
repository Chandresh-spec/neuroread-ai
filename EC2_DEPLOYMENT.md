# Deploying NeuroReader on AWS EC2

## 1. Launch EC2 Instance
- **AMI:** Ubuntu 24.04 LTS (64-bit)
- **Instance type:** `t3.small` or `t3.medium` (minimum 2 GB RAM recommended for building React + 9 containers)
- **Storage:** 25–30 GB gp3
- **Security Group Inbound Rules:**
  - `22` (SSH) — **Your IP only**
  - `80` (HTTP) — `0.0.0.0/0`
  - `443` (HTTPS) — `0.0.0.0/0`
  - *(Do NOT expose `5432`, `6379`, `8000`, `8001`, or `8002` publicly.)*
- **IAM Role (Recommended):** Attach an EC2 IAM role granting `s3:PutObject`, `s3:GetObject`, `s3:HeadObject`, `s3:DeleteObject` on:
  - `arn:aws:s3:::neuroread-private-storage/users/*`
  - `arn:aws:s3:::neuroread-private-storage/bookstore/*`

## 2. Install Docker & Clone Repo on EC2
```bash
sudo apt update && sudo apt install -y git docker.io docker-compose-v2
sudo usermod -aG docker $USER
newgrp docker

git clone https://github.com/Chandresh-spec/neuroread-ai.git
cd neuroread-ai
```

## 3. Configure Environment & RSA Keys
```bash
cp .env.ec2.example .env
nano .env   # Fill in domain/EC2 IP, strong secrets, Groq key, Google OAuth credentials

# Generate RSA signing keys for Auth Service (once per environment)
mkdir -p services/auth_service/secrets
python3 services/auth_service/scripts/generate_keys.py
```

## 4. Build & Start Containers
```bash
docker compose up -d --build
```

## 5. Run Database Migrations & Seed Categories
```bash
# Auth Service migrations
docker compose exec auth_service alembic upgrade head

# Create Storage DB (first time only)
docker compose exec auth_postgres psql -U neuroread -d neuroread_auth -c "CREATE DATABASE neuroread_storage;"

# Django Storage migrations & 20 official book categories
docker compose exec storage_service python manage.py migrate
docker compose exec storage_service python manage.py shell -c "from storage.views.book_views import _ensure_default_categories; _ensure_default_categories()"
```

## 6. Update External Settings
1. **AWS S3 Bucket CORS** — add your EC2 IP or domain to `AllowedOrigins`:
   ```json
   [
     {
       "AllowedHeaders": ["*"],
       "AllowedMethods": ["GET", "PUT", "POST", "HEAD"],
       "AllowedOrigins": ["http://YOUR_DOMAIN_OR_EC2_IP", "https://YOUR_DOMAIN_OR_EC2_IP"],
       "ExposeHeaders": ["ETag", "Content-Range", "Accept-Ranges", "Content-Length"]
     }
   ]
   ```
   *(Note: `Content-Range`, `Accept-Ranges`, and `Content-Length` are required for PDF.js HTTP Range streaming!)*
2. **Google Cloud Console (OAuth)** — add:
   - Authorized JS Origin: `https://YOUR_DOMAIN` (or `http://YOUR_EC2_IP`)
   - Authorized Redirect URI: `https://YOUR_DOMAIN/api/auth/v1/google/callback`

## 7. Enable HTTPS (Recommended for Production)
Once you point a domain name to your EC2 Elastic IP:
1. Run Certbot (`certbot --nginx -d yourdomain.com`) or terminate TLS at an AWS Application Load Balancer / Cloudflare.
2. Update `.env`:
   - `COOKIE_SECURE=true`
   - `FRONTEND_ORIGIN=https://yourdomain.com`
   - `GOOGLE_REDIRECT_URI=https://yourdomain.com/api/auth/v1/google/callback`
3. Restart `auth_service` and `nginx`:
   ```bash
   docker compose up -d auth_service nginx
   ```
