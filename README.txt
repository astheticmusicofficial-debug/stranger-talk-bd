STRANGER TALK BD - v3.3

FILES
  server.js            the chat server (rules, limits, bans, groups)
  package.json / package-lock.json
  public/              the website (index.html, style.css, app.js, terms.html, privacy.html)
  public/vendor/       the adult-photo checker (runs inside the visitor's browser). Upload this folder too (about 7 MB).
  nginx.conf, ecosystem.config.js   only for Oracle Cloud (see below)

RUN ON YOUR OWN COMPUTER
  npm install
  npm start
  open http://localhost:3000     (demo mode: http://localhost:3000/?demo=1 works only on localhost)

UPDATE THE LIVE SITE (Render + GitHub)
  1. On GitHub open your repository, press "Add file" > "Upload files".
  2. Drag these in: server.js, package.json, package-lock.json, README.txt, nginx.conf, ecosystem.config.js,
     and the files INSIDE the public folder (index.html, style.css, app.js, terms.html, privacy.html and the vendor folder).
     Do NOT delete public/google0c7a8a4b64e05d53.html (Google verification). Uploading never deletes it.
  3. Commit. Render updates itself in 2-3 minutes.
  4. On Render > Environment, add (optional but recommended):
       CONTACT_EMAIL     = your real abuse/legal email (shown on the site, Terms and Privacy)
       MAX_ACTIVE_USERS  = 350   (Render Free)
       ALLOWED_ORIGINS   = only needed if you also want to test on the xxx.onrender.com address
                           (default allows strangertalkbd.online and www.strangertalkbd.online)

ENVIRONMENT SETTINGS (all optional)
  MAX_ACTIVE_USERS (350)   people connected at once. Visitors above this wait quietly on "Looking for a stranger..."
  MEM_LIMIT_MB (512)       RAM of your server. New visitors wait when 80% is used.
  MAX_CONN_PER_IP (30)     connections per IP. Mobile networks share IPs, so do not set this to 2 or 3.
  MAX_HANDSHAKES_PER_MIN (60)
  BAN_BY_IP (off)          set to 1 to ALSO ban the IP address. Risky on mobile data (see notes).
  CONTACT_EMAIL, ALLOWED_ORIGINS

ORACLE CLOUD ALWAYS FREE (when you outgrow Render Free)
  - Ubuntu ARM VM. Install Node 18+, nginx and pm2 (npm i -g pm2).
  - ulimit -n 65535   (add "* soft nofile 65535" and "* hard nofile 65535" to /etc/security/limits.conf, then log in again)
  - copy this folder, run npm install, then: pm2 start ecosystem.config.js && pm2 save && pm2 startup
  - copy nginx.conf to /etc/nginx/nginx.conf (check domain names inside), then: sudo nginx -t && sudo systemctl reload nginx
  - Cloudflare Free: Proxy ON (orange cloud), WebSockets ON, SSL mode Full, Always Use HTTPS ON.
  - Run ONE copy of the app only (chat state is in memory).

NEW IN v3.3
  badwords.json        the blocked-word list (Bangla, Banglish, English, Hindi). Edit it any time, restart the server (it also reloads itself within 1 minute).
  public/sounds/       the 5 meme sounds for Adda (kept as you gave them, about 325 KB in total)
  admin/               the hidden owner panel files. They are NOT inside the public folder.

HIDDEN OWNER PANEL (off until you set BOTH variables on Render > Environment)
  ADMIN_PATH      = a secret address that only you know, for example /panel-x7k29q   (8+ characters, starts with /)
  ADMIN_PASSWORD  = a long password (8+ characters)
  Then open  https://strangertalkbd.online/panel-x7k29q  on your phone.
  The panel is not linked anywhere, not in robots.txt or sitemap.xml, and sends X-Robots-Tag: noindex, nofollow.
  5 wrong passwords lock that IP for 15 minutes. Nothing about it is stored in GitHub (only these two variables on Render).
  It shows real numbers only: online, Adda, active chats, visits, chats started, bans, reports, and an Unban button.

NEW IN v3.4
  Slim game card (4 games: Truth & Dare, Would You Rather, This or That, Never Have I Ever), Watch Together (YouTube Movie Room for 2),
  instant online counter below 200 people, admin panel address works with or without the last slash.
  Note: the Referrer-Policy is now strict-origin-when-cross-origin (YouTube players need to see your site name) and the security policy allows YouTube.

NEW IN v3.5
  - Server-authoritative games: same game offered to both phones at the same instant after 10 messages (re-offered after 8-10 messages),
    authoritative starter state snapshots, bigger dark-green game card with keyboard auto-minimise on touch devices.
  - Watch Together invite inside normal 1-on-1 chat after 60s and 4 messages.
  - Persistent Movie Rooms (2 seats, seat reuse, mid-video join sync, 5-min idle exemption while playing, new video permission,
    rate guard, host drift heartbeat, autoplay-blocked mute/tap-to-play fix).
  - Shared text rules (public/rules.js): spelled-out & mixed numbers (7+ digits), link tricks, invisible/blank/tall spam blocker,
    upgraded profanity/violence/sexual filter (badwords.json).
  - Adda: 20 unique animal emoji names, own name visible, post-leave report (10 min), 30s/5m rejoin cooldown, 8 meme sounds.
  - Admin panel: Movie Room stats, Peak Online, Queue counts, Safety blocked stats, Clear Adda History & Pause/Resume Adda Sounds.
  - Movie Room Ghost-Room & Auto-Skip fixes (client pagehide leave, dead-socket pruning, 2-ping tolerance).
  - Premium Dark-Emerald Home UI + Truth & Dare with Suggestion button.
  - Optional Account (username + password + recovery code) + No-Drop Friend Requests + Live Online Status + Movie/Chat Invites.
  - Database env var for Render Free (e.g. Supabase or Neon PostgreSQL Free):
      DATABASE_URL = postgresql://...   (if unset, uses in-memory storage for local testing)
  - Optional YouTube Data API v3 key (for live Ready Playlists & 24h cached Search in Movie Room):
      YT_API_KEY   = AIza...            (if unset, Ready Playlists use built-in curated fallback)
  Upload these changed/new files: server.js, db.js, badwords.json, package.json, package-lock.json, README.txt, admin/admin.html, admin/admin.js,
  public/index.html, public/style.css, public/app.js, public/rules.js, public/privacy.html, public/terms.html, public/sounds/ (3 new mp3s).
