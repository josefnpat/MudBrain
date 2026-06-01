# MudBrain

An AI-powered MUD client that connects any OpenRouter-compatible model to a telnet MUD.

## Usage

```bash
cp config.default.json config.json
```

Edit `config.json` with your API key, model, and MUD server:

```json
{
  "prompt": "You are connected to a MUD. Be a good player.",
  "ApiKey": "your-openrouter-api-key",
  "Model": "google/gemini-2.0-flash-001",
  "ApiBaseUrl": "https://openrouter.ai/api/v1",
  "DefaultRequestTime": 5,
  "MinRequestTime": 1.0,
  "MaxRequestTime": 10.0,
  "MudServer": "localhost",
  "MudPort": 49458
}
```

Then run:

```bash
node MudBrain.js
```

No dependencies needed — uses Node.js built-in `fetch` and `net`.
