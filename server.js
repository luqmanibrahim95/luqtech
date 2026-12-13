// server.js
require('dotenv').config();
const express = require('express');
const bodyParser = require('body-parser');
const cookieParser = require('cookie-parser');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

// Middlewares
const parseUser = require('./middleware/parseUser');

const COOKIE_SECRET = process.env.COOKIE_SECRET;

if (!COOKIE_SECRET) {
  throw new Error('COOKIE_SECRET belum ditetapkan dalam environment variables.');
}

app.use(bodyParser.urlencoded({ extended: true }));
app.use(express.json());
app.use(cookieParser(COOKIE_SECRET));
app.use(parseUser);
// Persistent profile images; existing public URLs remain unchanged.
app.use('/uploads/profiles', express.static(path.join(__dirname, 'storage', 'profiles'), { index: false, redirect: false }));
// Legacy local images remain readable through the original public middleware.
app.use(express.static(path.join(__dirname, 'public')));

// Protected route untuk dashboard
app.get('/dashboard.html', (req, res) => {
  const user = req.user;

  console.log('🔐 Akses dashboard:', user?.email || 'Tanpa login');

  if (!user) {
    console.log('🔁 Redirect ke login page');
    return res.redirect('/');
  }

  console.log('📄 Hantar dashboard.html');
  res.sendFile(path.join(__dirname, 'public', 'dashboard.html'));
});

// Root route
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Import routes
const companyRoutes = require('./routes/company');
const authRoutes = require('./routes/auth');
const planningRoutes = require('./routes/planning');
const procedureRoutes = require('./routes/procedure');
const formRoutes = require('./routes/forms');
const orgChartRoute = require('./routes/org_chart');
const departmentRoutes = require('./routes/department');
const planningProjectRoutes = require('./routes/planning_projects');
const planningCalendarRoutes = require('./routes/planning_calendars');
const sidebarRoutes = require('./routes/sidebar');
const workspaceRoutes = require('./routes/workspace');

app.use('/api/custom-fields', require('./routes/company_custom_fields'));
app.use('/api', companyRoutes);
app.use('/api', authRoutes);
app.use('/api', planningRoutes);
app.use('/api/procedures', procedureRoutes);
app.use('/api/forms', formRoutes);
app.use('/api/org-chart', orgChartRoute); 
app.use('/api/departments', departmentRoutes);
app.use('/api/planning-projects', planningProjectRoutes);
app.use('/api/planning-calendars', planningCalendarRoutes);
app.use('/api/sidebar', sidebarRoutes);
app.use('/api/workspace', workspaceRoutes);

// Start server
app.listen(PORT, () => {
  console.log(`🚀 Server ready di http://localhost:${PORT}`);
  console.log('✅ DB_HOST:', process.env.DB_HOST);
  console.log('✅ DB_PORT:', process.env.DB_PORT);
  console.log('✅ DB_USER:', process.env.DB_USER);
  console.log('✅ DB_NAME:', process.env.DB_NAME);
});
