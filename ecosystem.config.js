// PM2 config for Oracle Cloud Always Free (or any Linux server). Start with:  pm2 start ecosystem.config.js
module.exports = {
  apps: [{
    name: 'stranger-talk-bd',
    script: 'server.js',
    instances: 1,               // one process: all chat state lives in memory, so do NOT run several copies
    exec_mode: 'fork',
    autorestart: true,
    max_memory_restart: '18G',  // restart if memory ever goes crazy (Oracle free VM has 24 GB)
    env: {
      NODE_ENV: 'production',
      PORT: 3000,
      MAX_ACTIVE_USERS: 10000,  // Render Free: 350.  Oracle 24 GB: 10000 or more
      MEM_LIMIT_MB: 20000,      // new visitors wait quietly when 80% of this is used
      MAX_CONN_PER_IP: 60,      // mobile networks share IPs, keep this generous
      ALLOWED_ORIGINS: 'https://strangertalkbd.online,https://www.strangertalkbd.online',
      CONTACT_EMAIL: 'abuse@strangertalkbd.online'
    }
  }]
};
