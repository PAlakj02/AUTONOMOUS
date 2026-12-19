# AI Exam Coach (ConnectAI Studio)

Turns a student's own notes, worksheets and past papers into **verified practice papers**, marks
their **handwritten answers from a photo**, and builds the next paper around their **weak topics**.
Also includes a design studio for posters, logos, flyers, worksheets and notes. Everything prints
on any printer through the device's own print window.

**One website, nothing else to run.** It deploys to Vercel as a single project:

- Pages and app logic run in the browser; papers, designs and marks are saved in the browser
  (IndexedDB) for each signed-in student.
- AI work goes through one server function (`src/lib/ai-server.ts`) that runs as a Vercel
  function and keeps the Gemini key secret. It only answers signed-in students.
- With no Gemini key the whole app still works, using built-in offline generators.

## Deploy on Vercel

1. Import this repo in Vercel (framework is detected automatically; Root Directory = repo root).
2. Project -> Settings -> Environment Variables:
   - `GEMINI_API_KEY` = your key from Google AI Studio (aistudio.google.com)
   - optional `VITE_DEMO_MODE` = `true` to let anyone try it without signing in
3. Deploy. Then in Firebase console -> Authentication -> Settings -> Authorized domains, add your
   `*.vercel.app` domain so Google sign-in works there.

## Run locally

```bash
npm install
cp .env.example .env   # add GEMINI_API_KEY (optional)
npm run dev
```

## Where things are

| | |
|---|---|
| `src/lib/ai-server.ts` | the server function: Gemini calls, prompts, sign-in check |
| `src/lib/api.ts` | app logic: design flow, paper pipeline, marking, print history |
| `src/lib/engine/` | paper blueprint + verification, offline generators, safety check, printable pages |
| `src/lib/store.ts` | saving in the browser |
| `src/routes/studio/` | Design, Mock paper and Printing pages |
