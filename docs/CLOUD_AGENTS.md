# Cloud Agents Setup Guide

This guide explains how to set up background agents that run on a cloud server and connect to Jarvis. This is the advanced setup — you can use Jarvis without it.

---

## What Are Cloud Agents?

Cloud agents are Python scripts that run on a schedule on a persistent Ubuntu VM. They do work in the background while you sleep:

| Agent | Schedule | What It Does |
|---|---|---|
| Meta Ads Agent | Daily at 5am UTC | Pulls ad performance, saves daily reports, flags anomalies |
| Social Media Agent | Sundays at 6am UTC | Generates weekly content drafts (posts, carousels, promos) |
| Video Editor Agent | On demand | Processes video review queue |

Jarvis connects to these agents via a **Cloud API** — a FastAPI service running on your cloud server.

---

## Architecture

```
Jarvis (Manus web app)
    ↓ HTTP requests
Cloud API (FastAPI at /jarvis-feed)
    ↓ reads files / controls processes
Meta Ads Agent    Social Media Agent    Video Editor Agent
(cron)            (cron)                (on demand)
```

---

## Step 1 — Get a Cloud Server

You need a persistent Ubuntu VM. Options:
- **AWS EC2** — t3.micro is sufficient for the agents
- **DigitalOcean Droplet** — $6/month basic droplet works
- **Google Cloud Compute Engine** — e2-micro free tier works
- **Hetzner** — cheapest option in Europe

Minimum specs: 1 vCPU, 1GB RAM, Ubuntu 22.04 LTS.

---

## Step 2 — Install Dependencies on the Server

SSH into your server and run:

```bash
# Update system
sudo apt update && sudo apt upgrade -y

# Install Python 3.11+
sudo apt install python3 python3-pip python3-venv -y

# Install Node.js 22
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install nodejs -y

# Install PM2 (process manager)
sudo npm install -g pm2

# Install Nginx (reverse proxy)
sudo apt install nginx -y
sudo systemctl enable nginx
```

---

## Step 3 — Deploy the Cloud API

The Cloud API is a FastAPI service that Jarvis calls to get agent data and send control commands.

Create the project directory:
```bash
mkdir -p ~/jarvis-cloud-api
cd ~/jarvis-cloud-api
python3 -m venv venv
source venv/bin/activate
pip install fastapi uvicorn
```

Create `main.py` — see the example in `jarvis-cloud-api/main.py` in this repo. The key endpoints are:

```
GET  /feed/brief      → Morning brief (combines all agent data)
GET  /feed/agents     → Status of all agents
POST /control/pause/{agent_id}    → Pause an agent's cron job
POST /control/restart/{agent_id}  → Resume + trigger immediate run
POST /control/task/{agent_id}     → Assign a task to an agent
```

Start with PM2:
```bash
pm2 start "uvicorn main:app --host 127.0.0.1 --port 7700" --name jarvis-cloud-api
pm2 save
pm2 startup
```

---

## Step 4 — Configure Nginx

Create `/etc/nginx/sites-available/jarvis`:
```nginx
server {
    listen 80;
    server_name YOUR_SERVER_IP;

    location /jarvis-feed/ {
        proxy_pass http://127.0.0.1:7700/;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
    }
}
```

Enable it:
```bash
sudo ln -s /etc/nginx/sites-available/jarvis /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl reload nginx
```

Test: `curl http://YOUR_SERVER_IP/jarvis-feed/feed/brief`

---

## Step 5 — Connect Jarvis to Your Cloud API

In `server/routers.ts`, find all occurrences of:
```typescript
const CLOUD_API = 'http://YOUR_CLOUD_SERVER_IP/jarvis-feed';
```

Replace `YOUR_CLOUD_SERVER_IP` with your actual server IP or domain.

> **Security note:** The current setup uses HTTP. For production, add SSL (Let's Encrypt is free) and consider adding an API key header to protect the endpoints.

---

## Step 6 — Set Up the Meta Ads Agent

The Meta Ads Agent pulls daily performance data from your ad accounts.

```bash
mkdir -p ~/meta-ads-agent/reports/daily
mkdir -p ~/meta-ads-agent/logs
```

Create `~/meta-ads-agent/daily_review.py` — this script should:
1. Connect to Meta Graph API using your access token
2. Pull yesterday's metrics (spend, impressions, clicks, CTR, CPM, purchases)
3. Save a report to `reports/daily/daily_review_YYYY-MM-DD.txt`
4. Log any anomalies (zero spend, high CPM, etc.)

Create `~/meta-ads-agent/secrets.conf` (permissions 600 — never commit this):
```bash
export META_ACCESS_TOKEN="your_long_lived_token_here"
export AD_ACCOUNT_ID="act_your_account_id"
```

Add to crontab (`crontab -e`):
```
0 5 * * * /home/ubuntu/meta-ads-agent/run_daily.sh
```

---

## Step 7 — Set Up the Social Media Agent

The Social Media Agent generates weekly content drafts.

```bash
mkdir -p ~/social-media-agent/memory
mkdir -p ~/social-media-agent/logs
```

The agent architecture (4 sub-agents):
1. **Research Agent** — reads RSS feeds, finds trending topics
2. **Copywriter Agent** — generates post copy for the week
3. **Designer Agent** — creates image prompts for each post
4. **Strategist Agent** — updates memory with what worked, plans next week

Create `~/social-media-agent/secrets.conf` (permissions 600):
```bash
export OPENAI_API_KEY="sk-your-key"
# Optional: notification channel
export TELEGRAM_BOT_TOKEN="your-bot-token"
export TELEGRAM_CHAT_ID="your-chat-id"
```

Add to crontab:
```
0 6 * * 0 /home/ubuntu/social-media-agent/run.sh
```

---

## Step 8 — Test the Connection

In Jarvis, click **MORNING BRIEF**. You should see:
- Cloud API status: ONLINE
- Agent data from your Meta Ads Agent
- Content pipeline status from your Social Media Agent

If you see "Cloud API unavailable", check:
1. Is the FastAPI service running? `pm2 status`
2. Is Nginx routing correctly? `curl http://localhost:7700/feed/brief`
3. Is your server IP correct in `server/routers.ts`?
4. Is port 80 open in your firewall? `sudo ufw allow 80`

---

## Security Recommendations

Before going live with real data:

1. **Add HTTPS** — use Let's Encrypt: `sudo apt install certbot python3-certbot-nginx && sudo certbot --nginx`
2. **Add an API key** — add a secret header check in FastAPI and send it from Jarvis
3. **Firewall** — only open ports 22 (SSH), 80 (HTTP), 443 (HTTPS)
4. **Secrets** — never commit `secrets.conf` files. Add them to `.gitignore`.
5. **Rotate tokens** — Meta access tokens expire. Set up a reminder to refresh them.

---

## Monitoring

Check agent health from Jarvis:
- Say "give me agents status" or "how are the agents"
- Click the **AGENTS** tab to see live status, last run time, and metrics
- Use the PAUSE / RESUME / RUN NOW buttons to control agents

Check PM2 directly on the server:
```bash
pm2 status
pm2 logs jarvis-cloud-api
```
