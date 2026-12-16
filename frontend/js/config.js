// Frontend settings.
//
// apiBaseUrl: where the backend API runs.
//   ""  (empty)  -> same server that serves this page (the default when you run `npm start` in backend/)
//   "https://your-backend.example.com" -> when this frontend is hosted separately (GitHub Pages, Netlify, ...).
//   Then also add this site's address to CORS_ORIGINS in backend/.env.
window.APP_CONFIG = {
  // Empty when the page is served by the backend itself (local `npm start`, or the Render URL directly).
  apiBaseUrl: location.hostname.endsWith(".netlify.app") ? "https://chatbot-wly2.onrender.com" : "",
};
