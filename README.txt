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
