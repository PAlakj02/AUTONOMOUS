// Demo mode: set VITE_DEMO_MODE=true to let anyone try the studio without
// signing in (useful for a public competition link). Everything else works the
// same: with GEMINI_API_KEY set the AI is real, without it the offline
// generators are used.
export const DEMO_MODE = import.meta.env["VITE_DEMO_MODE"] === "true";
