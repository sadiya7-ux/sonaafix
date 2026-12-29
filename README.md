# SonaFix

SonaFix is a responsive React prototype for smartphone-based acoustic diagnosis of household appliances. It is based on the BMS Institute of Technology and Management societal project report.

## Features

- Splash, authentication, dashboard, appliance catalogue, maintenance and profile workflows
- Appliance selection and 10-second microphone recording
- Image upload/camera capture and combined diagnosis file storage
- Owner-protected uploads and diagnosis reports
- SQLite appliance, maintenance, notification and feedback tables
- Guided appliance-specific troubleshooting questionnaire
- Detailed preliminary report with technician-ready summary
- PDF report generation
- General-purpose HomeBot with provider-backed AI and persistent conversations
- Browser text-to-speech with play, pause, resume and stop controls
- JWT authentication and bcrypt password hashing with SQLite persistence
- Personal diagnosis and chat database tables

## Run locally

```bash
npm install
npm run dev
npm run server
```

Open the local URL shown by Vite. Microphone recording requires browser permission and normally works on `localhost` or HTTPS.

HomeBot requires a genuine backend AI provider. Configure either:

- `SONAFIX_AI_API_KEY`, `SONAFIX_AI_API_URL`, `SONAFIX_AI_MODEL` for an OpenAI-compatible provider, or
- a Google AI API key with the Gemini-compatible URL `https://generativelanguage.googleapis.com/v1beta/openai/chat/completions` and model `gemini-3.5-flash-lite` for Gemini chat, audio, and image analysis, or
- `SONAFIX_AI_PROVIDER=ollama`, `SONAFIX_OLLAMA_URL`, and `SONAFIX_AI_MODEL` for a local Ollama model.

API keys remain in backend environment variables and are never served to the frontend. If no provider is available, HomeBot displays an unavailable/configuration status instead of pretending to generate AI answers.

## Build

```bash
npm run build
npm run preview
```

## Prototype limitation

This project demonstrates the proposed workflow and interface. It does not contain a trained YAMNet/TensorFlow Lite audio model, so audio is stored and marked inconclusive rather than falsely classified. Image findings require a configured vision-capable AI provider. Diagnosis reports must not be presented as guaranteed real-world results.
