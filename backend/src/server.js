const env = require('./config/env');
const { createApp } = require('./app');

const app = createApp();

app.listen(env.port, () => {
  console.log(`Tsekpoint backend running on http://localhost:${env.port}`);
});
