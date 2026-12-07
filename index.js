const express = require('express');
const chalk = require('chalk');
const fs = require('fs');
const cors = require('cors');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 4000;

app.enable('trust proxy');
app.set('json spaces', 2);
app.use(cors());
app.use(express.json({ limit: Infinity }));
app.use(express.urlencoded({ extended: true, limit: Infinity, parameterLimit: Infinity }));
app.use(express.static(path.join(__dirname, 'src')));

const settings = {
  name: 'api zaidev',
  description: 'API Alight Motion magic link dan Olma AI assistant.',
  apiSettings: { creator: '𝓩aidie - t.me/zdven' },
  linkWhatsapp: 'https://whatsapp.com/channel/0029VbDXLvz545v2E4iNgR1F'
};

global.apikey = ['qsr', '1'];

app.use((req, res, next) => {
  const originalJson = res.json.bind(res);
  res.json = (data) => {
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      const { creator, domain, ...payload } = data;
      return originalJson({
        creator: creator || '𝓩aidie - t.me/zdven',
        domain: domain || `${req.protocol}://${req.get('host')}`,
        ...payload
      });
    }
    return originalJson(data);
  };
  next();
});

const apiFolder = path.join(__dirname, 'api');
const allowedEndpointFiles = new Set(['send-magic.js', 'verify-magic.js', 'olma.js', 'yt-search.js', 'music-stream.js', 'music-lyrics.js', 'downloader-aio.js', 'ai-webtoprompt.js', 'alightmotion-presetfinder.js']);
const rawEndpoints = {};
let totalRoutes = 0;

function convertParametersForFrontend(parameters) {
  if (!parameters) return {};
  const converted = {};
  for (const [name, config] of Object.entries(parameters)) {
    converted[name] = {
      type: config.type || 'string',
      ...(config.required !== undefined && { required: config.required }),
      ...(config.example && { example: config.example }),
      ...(config.value && { value: config.value }),
      ...(config.selection && { selection: config.selection })
    };
  }
  return converted;
}

function registerEndpoint(endpoint, file) {
  if (!endpoint || !endpoint.name || !(endpoint.desc || endpoint.description) ||
      !endpoint.category || !endpoint.path || typeof endpoint.run !== 'function') {
    throw new Error(`Format endpoint tidak valid: ${file}`);
  }

  const routePath = endpoint.path.split('?')[0];
  const method = String(endpoint.method || 'GET').toLowerCase();
  if (!['get', 'post', 'put', 'patch', 'delete'].includes(method)) {
    throw new Error(`HTTP method tidak didukung di ${file}: ${method}`);
  }

  app[method](routePath, (req, res, next) => {
    Promise.resolve(endpoint.run(req, res, next)).catch(next);
  });

  if (!rawEndpoints[endpoint.category]) rawEndpoints[endpoint.category] = [];
  rawEndpoints[endpoint.category].push({
    name: endpoint.name,
    description: endpoint.description || endpoint.desc,
    path: endpoint.path,
    method: endpoint.method || 'GET',
    parameters: convertParametersForFrontend(endpoint.parameters),
    ...(endpoint.innerDesc ? { innerDesc: endpoint.innerDesc } : {}),
    ...(endpoint.body ? { body: endpoint.body } : {})
  });

  totalRoutes += 1;
  console.log(chalk.green(`Loaded endpoint: ${file} → ${endpoint.name}`));
}

// Explicit allowlist: no other API files can be exposed as routes.
for (const file of allowedEndpointFiles) {
  const fullPath = path.join(apiFolder, file);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`Endpoint wajib tidak ditemukan: ${file}`);
  }
  const endpoint = require(fullPath);
  registerEndpoint(endpoint.endpoint || endpoint, file);
}

console.log(chalk.green(`Total API endpoints: ${totalRoutes}`));
global.rawEndpoints = rawEndpoints;

function getEndpointCategories() {
  return Object.keys(rawEndpoints).sort((a, b) => a.localeCompare(b)).map(category => ({
    name: category,
    items: rawEndpoints[category]
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(endpoint => ({
        name: endpoint.name,
        method: endpoint.method || 'GET',
        path: endpoint.path,
        description: endpoint.description,
        parameters: endpoint.parameters || {}
      }))
  }));
}

// Internal metadata used by the documentation pages.
app.get('/settings', (req, res) => {
  const categories = getEndpointCategories();
  res.json({
    ...settings,
    categories,
    metadata: {
      totalEndpoints: totalRoutes,
      totalCategories: categories.length,
      version: 'v2.0',
      lastUpdated: new Date().toISOString()
    }
  });
});

app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'src/home.html')));
app.get('/docs', (req, res) => res.sendFile(path.join(__dirname, 'src/docs.html')));
app.get('/playground', (req, res) => res.sendFile(path.join(__dirname, 'src/docs.html')));
app.get('/health', (req, res) => res.json({
  status: 'healthy',
  serverTime: new Date().toISOString(),
  uptime: process.uptime(),
  endpoints: totalRoutes
}));

app.use((err, req, res, next) => {
  console.error(err);
  if (res.headersSent) return next(err);
  res.status(500).json({ status: false, error: 'Terjadi kesalahan internal.' });
});

app.listen(PORT, () => {
  console.log(chalk.green(`Server is running on port ${PORT}`));
  console.log(chalk.cyan(`Documentation: http://localhost:${PORT}/docs`));
  console.log(chalk.cyan(`Active API endpoints: ${totalRoutes}`));
});

module.exports = app;
