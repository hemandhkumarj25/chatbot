// Frontend settings.
//
// apiBaseUrl: where the backend API runs.
//   ""  (empty)  -> same server that serves this page (the default when you run `npm start` in backend/)
//   "https://your-backend.example.com" -> when this frontend is hosted separately (GitHub Pages, Netlify, ...).
//   Then also add this site's address to CORS_ORIGINS in backend/.env.
window.APP_CONFIG = {
  apiBaseUrl: "",
};
