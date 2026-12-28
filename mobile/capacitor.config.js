const appUrl = process.env.SHOPPING_LIST_APP_URL;
let url;
try {
  url = new URL(appUrl ?? '');
} catch {
  throw new Error('SHOPPING_LIST_APP_URL must be the HTTPS origin of the deployed app');
}
if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
  throw new Error('SHOPPING_LIST_APP_URL must be the HTTPS origin of the deployed app');
}

module.exports = {
  appId: 'app.shoppinglist.mobile',
  appName: 'Shopping List',
  webDir: 'www',
  server: {
    url: url.origin,
    cleartext: false,
  },
};
