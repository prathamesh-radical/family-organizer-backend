require('dotenv').config();
const path = require('path');
const express = require('express');
const cors = require('cors');
const routes = require('./routes');
const { ensureUploadDir } = require('./controllers/mediaController');
const {
  cleanupExpiredAvatars,
  cleanupOrphanedAvatarDuplicates,
} = require('./services/avatarStorage');

const app = express();
const PORT = process.env.PORT || 3000;

ensureUploadDir();

app.use(cors());
app.use(express.json({ limit: '12mb' }));
app.use('/uploads', express.static(path.join(__dirname, '../uploads')));
app.use('/api', routes);

app.get("/", (req, res) => {
    res.send("Hello Family Organizer");
});

app.use((err, _req, res, _next) => {
  console.error('Unhandled error:', err);
  res.status(500).json({ success: false, message: err.message || 'Internal server error' });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Famly API running on ${PORT}`);
});

async function cleanupAvatars() {
  await cleanupExpiredAvatars();
  await cleanupOrphanedAvatarDuplicates();
}

const avatarCleanupTimer = setInterval(() => {
  cleanupAvatars().catch((error) => {
    console.error('Avatar cleanup failed:', error);
  });
}, 60 * 1000);
avatarCleanupTimer.unref();
cleanupAvatars().catch((error) => {
  console.error('Avatar cleanup failed:', error);
});