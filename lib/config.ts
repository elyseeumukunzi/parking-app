// Set EXPO_PUBLIC_API_URL in .env.local (gitignored) to test against a local server,
// e.g. EXPO_PUBLIC_API_URL=http://192.168.x.x/parking-app/api.php?endpoint=
const CONFIG = {
  API_BASE_URL: process.env.EXPO_PUBLIC_API_URL || 'https://standtogetherforchange.org/api.php?endpoint=',
};

export default CONFIG;
