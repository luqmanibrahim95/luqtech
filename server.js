// server.js
require('dotenv').config();
const express = require('express');
const bodyParser = require('body-parser');
const cookieParser = require('cookie-parser');

const app = express();
app.disable('x-powered-by');
const {createRequestSecurity,securityHeaders}=require('./middleware/request_security');
const requestSecurity=createRequestSecurity();
app.use(securityHeaders);
const PORT = process.env.PORT || 3000;

// Middlewares
const parseUser = require('./middleware/parseUser');

const COOKIE_SECRET = process.env.COOKIE_SECRET;

if (!COOKIE_SECRET) {
  throw new Error('COOKIE_SECRET belum ditetapkan dalam environment variables.');
}

// Stripe signatures require the untouched request body. Mount before all parsers/auth.
const { createBillingService } = require('./utils/stripe_billing_service');
const { createBillingRouter, createWebhookHandler } = require('./routes/stripe_billing');
const pool = require('./db/db');
const { accessEnabled } = require('./utils/subscription_access');
const { createAccessMiddleware } = require('./middleware/subscription_access');
const { createDocumentAccess } = require('./middleware/company_document_access');
const { mountProtectedAssets, mountRetiredModuleGuards } = require('./middleware/protected_routes');
const subscriptionAccessEnabled = accessEnabled();
const billingMode = require('./utils/billing_environment').resolveBillingMode();
const billingService = createBillingService({ pool });
const billingPermissions = require('./utils/billing_admins').createBillingAdminService(pool);
const access = createAccessMiddleware({ pool, enabled: subscriptionAccessEnabled, providerMode: billingMode });
const docs = createDocumentAccess(pool);
const moduleAccess = require('./middleware/module_permissions').createModuleGuard(pool);
app.post('/api/stripe/webhook', express.raw({ type: 'application/json', limit: '1mb' }), createWebhookHandler(billingService));

app.use('/api', requestSecurity.originGuard);
app.use(bodyParser.urlencoded({ extended: true }));
app.use(express.json());
app.use(cookieParser(COOKIE_SECRET));
app.use(parseUser);
// Always protect private assets, including when billing and access enforcement are OFF.
mountRetiredModuleGuards(app);
mountProtectedAssets(app,{root:__dirname,docs});

// Import routes
const companyRoutes = require('./routes/company');
const authRoutes = require('./routes/auth');
const planningRoutes = require('./routes/planning');
const orgChartRoute = require('./routes/org_chart');
const departmentRoutes = require('./routes/department');
const planningProjectRoutes = require('./routes/planning_projects');
const planningCalendarRoutes = require('./routes/planning_calendars');
const sidebarRoutes = require('./routes/sidebar');
const workspaceRoutes = require('./routes/workspace');

// Subscription access check occurs before module handlers and upload middleware.
app.use('/api', requestSecurity.sessionGuard);
// Session status/activity are personal authentication APIs; no subscription check or Stripe call.
app.use('/api', require('./routes/session').createSessionRouter(pool));
// Personal signature storage, owner-only and independent of company billing.
app.use('/api', require('./routes/user_signature').createUserSignatureRouter(require('path').join(__dirname,'storage','user-signatures')));
app.use('/api', access.guard);
app.get('/api/access/status', access.status);
app.use('/api',moduleAccess.api);
app.use('/api',require('./routes/company_roles').createCompanyRolesRouter(pool));

// Company billing replaces the Stage 1 temporary Checkout endpoint.
app.use('/api', createBillingRouter({ service: billingService, permissions: billingPermissions }));

app.use('/api/custom-fields', require('./routes/company_custom_fields'));
app.use('/api', companyRoutes);
app.use('/api', authRoutes);
app.use('/api', planningRoutes);
app.use('/api/org-chart', orgChartRoute); 
app.use('/api/departments', departmentRoutes);
app.use('/api/planning-projects', planningProjectRoutes);
app.use('/api/planning-calendars', planningCalendarRoutes);
app.use('/api/sidebar', sidebarRoutes);
app.use('/api/workspace', workspaceRoutes);
app.use('/api/documents', require('./routes/document').createDocumentRouter(pool));
app.use('/api/flowcharts', require('./routes/flowchart').createFlowchartRouter(pool));

// Do not disclose stack traces or database error details to browsers.
app.use((err,req,res,next)=>{
  if(res.headersSent)return next(err);
  const status=Number(err.status||err.statusCode);
  const code=status>=400&&status<500&&Number.isInteger(status)?status:500;
  if(code===500)console.error('Unhandled request error:',err.code||err.name||'Error');
  return res.status(code).json({success:false,message:code===500?'Server error.':'Invalid request.'});
});

// Start server
app.listen(PORT, () => {
  console.log(`🚀 Server ready di http://localhost:${PORT}`);
  console.log('✅ DB_HOST:', process.env.DB_HOST);
  console.log('✅ DB_PORT:', process.env.DB_PORT);
  console.log('✅ DB_USER:', process.env.DB_USER);
  console.log('✅ DB_NAME:', process.env.DB_NAME);
  console.log('Stripe billing:', billingMode.toUpperCase());
  console.log('Subscription access:', subscriptionAccessEnabled ? billingMode.toUpperCase()+' ENFORCED' : 'OFF');
});
