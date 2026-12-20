require("dotenv").config({ quiet: true });

const express = require("express");
const fs = require("node:fs/promises");
const path = require("node:path");

const app = express();
const port = process.env.PORT || 3000;
const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";

app.use(express.json({ limit: "8kb" }));

function parseQuestions(text) {
  return text
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => line && !line.startsWith("#"))
    .map(line => line.replace(/^([-*+]|\d+[.)])\s+/, "").trim())
    .filter(Boolean);
}

// Serve only the files used by the page.
app.get("/", (req, res) => res.sendFile(path.join(__dirname, "index.html")));
for (const file of ["index.html", "style.css", "prefilled.md", "userprofile.png"]) {
  app.get("/" + file, (req, res) => res.sendFile(path.join(__dirname, file)));
}

app.get("/api/prefilled", async (req, res) => {
  try {
    const text = await fs.readFile(path.join(__dirname, "prefilled.md"), "utf8");
    res.json(parseQuestions(text));
  } catch {
    res.status(500).json({ error: "Could not load suggested questions." });
  }
});

app.post("/api/ask", async (req, res) => {
  const question = typeof req.body?.question === "string" ? req.body.question.trim() : "";
  if (!question) return res.status(400).json({ error: "Please enter a question." });
  if (question.length > 500) {
    return res.status(400).json({ error: "Questions must be 500 characters or fewer." });
  }

  const key = process.env.GEMINI_API_KEY;
  if (!key) return res.status(500).json({ error: "The assistant is not configured yet." });

  let profile;
  try {
    profile = await fs.readFile(path.join(__dirname, "aboutme.md"), "utf8");
  } catch {
    return res.status(500).json({ error: "Could not load the portfolio information." });
  }

  const instruction = `You are the assistant for Sarim's portfolio.
If the question is about Sarim, including references to he, his, or you in this portfolio, answer only using the profile below. If the detail is absent, say you don't have that detail and suggest contacting him at the email in the profile.
For questions unrelated to Sarim, answer normally using your general knowledge.
Keep answers short and simple, 1 to 4 sentences unless the user asks for detail. Use plain text without Markdown headings.
Only share the phone number or email if the user asks for contact details, except for the missing-detail contact suggestion above.
Profile:
${profile}`;

  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: instruction }] },
          contents: [{ role: "user", parts: [{ text: question }] }]
        }),
        signal: AbortSignal.timeout(60000)
      }
    );
    if (!response.ok) {
      return res.status(502).json({ error: "Gemini could not answer right now. Please try again." });
    }
    const data = await response.json();
    const answer = data.candidates?.[0]?.content?.parts
      ?.filter(part => !part.thought && typeof part.text === "string")
      .map(part => part.text).join("").trim();
    if (!answer) return res.status(502).json({ error: "Gemini returned no answer. Please try again." });
    res.json({ answer });
  } catch {
    res.status(502).json({ error: "Could not reach Gemini. Please try again." });
  }
});

app.use((err, req, res, next) => {
  if (err.type === "entity.too.large") {
    return res.status(413).json({ error: "The request is too large." });
  }
  if (err instanceof SyntaxError) return res.status(400).json({ error: "Invalid JSON." });
  res.status(500).json({ error: "Something went wrong." });
});

app.listen(port, () => console.log(`Open http://localhost:${port}`));
