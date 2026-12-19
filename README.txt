STRANGER TALK BD - Random stranger chat (WhatsApp style)

RUN ON YOUR COMPUTER (to test)
1. Install Node.js (nodejs.org, the LTS button).
2. Open this folder in a terminal and run:
     npm install
     npm start
3. Open http://localhost:3000 in two browser tabs. Press "Start chatting" in both. They match each other.

PUT IT ONLINE (easy way: Render.com or Railway.app)
1. Upload this folder to a GitHub repository.
2. On Render: New > Web Service > choose the repo.
   Build command: npm install     Start command: npm start
3. Connect your domain in the service settings. HTTPS works automatically.
(Any VPS also works: copy the folder, run "npm install", then "npm start" with pm2.)

DEMO MODE (to test alone, no second tab needed)
Open  http://localhost:3000/?demo=1
A simulated stranger replies, reacts, shows the "weak signal" moment, and leaves after a few messages.
The online number is fake ONLY in demo mode. The real site (without ?demo=1) shows the real online count.

NEW IN THIS VERSION
- Adda group chat (up to 20 per room), report + 24 hour ban (more than 5 different reporters), link blocking,
  "recording audio" indicator, FAQ + About section for Google, phone layout fix.
- Demo mode (?demo=1) now works ONLY on localhost, so it cannot show fake data on your public site.

UPDATING YOUR LIVE SITE
Upload the new files to the same GitHub repository (replace server.js, package.json and the public folder).
Render updates the website by itself in 2-3 minutes.
